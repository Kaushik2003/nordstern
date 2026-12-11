import { Keypair, Transaction, TransactionBuilder, Networks } from '@stellar/stellar-sdk';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './_harness.js';
import type { HorizonLike } from '../qrpay/txValidator.js';

// Durable order management against a REAL Postgres, the deterministic MOCK provider (shaped like the live Gaian sandbox) and a scripted Horizon.
let tdb: TestDb; let pool: Pool; let S: typeof import('../qrpay/service.js'); let MockP: typeof import('../qrpay/mock.js').MockQrPayProvider; let provider: InstanceType<typeof MockP>;
let T = Date.parse('2026-12-12T10:00:00Z'); const clock = () => T; const adv = (sec: number) => { T += sec * 1000; };
const payer = Keypair.random(); const CUST = 'cust-1'; const OTHER = 'cust-2';
const QR = '00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B';

// ── scripted Horizon ──
interface Landed { hash: string; ledger: number; source: string; memo: string; to: string; amount: string; code: string; issuer: string; at: number; successful: boolean }
const chain = new Map<string, Landed>(); let submitCalls = 0; let submitMode: 'ok' | 'ambiguous_applied' | 'ambiguous_lost' | 'reject' | 'reject_after_apply' = 'ok'; let onSubmit: ((hash: string) => Promise<void>) | undefined; let horizonDown = false;
const record = (tx: Transaction, at = T, successful = true) => { const op: any = tx.operations[0]; const l: Landed = { hash: tx.hash().toString('hex'), ledger: 1000 + chain.size, source: tx.source, memo: String(tx.memo.value), to: op.destination, amount: op.amount, code: op.asset.code, issuer: op.asset.issuer, at, successful }; chain.set(l.hash, l); return l; };
const horizon: HorizonLike = {
  async getTransaction(h) { if (horizonDown) throw new Error('horizon down'); const l = chain.get(h); return l ? { successful: l.successful, source_account: l.source, memo_type: 'text', memo: l.memo, ledger: l.ledger, created_at: new Date(l.at).toISOString() } : null; },
  async getOperations(h) { const l = chain.get(h)!; return [{ type: 'payment', asset_code: l.code, asset_issuer: l.issuer, asset_type: 'credit_alphanum4', to: l.to, from: l.source, amount: l.amount }]; },
  async submit(xdr) {
    submitCalls++; const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction; const hash = tx.hash().toString('hex');
    if (onSubmit) await onSubmit(hash);
    if (submitMode === 'reject') throw Object.assign(new Error('{"transaction":"tx_bad_seq"}'), { definitive: true });
    if (submitMode === 'reject_after_apply') { record(tx); throw Object.assign(new Error('{"transaction":"tx_bad_seq"}'), { definitive: true }); }
    if (submitMode === 'ambiguous_lost') throw Object.assign(new Error('submission outcome unknown'), { ambiguous: true });
    const l = record(tx); if (submitMode === 'ambiguous_applied') throw Object.assign(new Error('submission outcome unknown'), { ambiguous: true });
    return { hash, ledger: l.ledger };
  },
};

const sign = (xdr: string, kp = payer) => { const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction; t.sign(kp); return t.toXDR(); };
const row = async (id: string) => (await pool.query('SELECT * FROM nordstern.qr_payments WHERE id=$1', [id])).rows[0];
const events = async (id: string) => (await pool.query('SELECT kind FROM nordstern.qr_payment_events WHERE payment_id=$1 ORDER BY id', [id])).rows.map((r) => r.kind);
async function newPayer(customerId = CUST) { await S.ensurePayer({ customerId, address: payer.publicKey() }); }
const start = (o: Partial<{ customerId: string; fiatAmount: number }> = {}) => S.startPayment({ customerId: o.customerId ?? CUST, payerAddress: payer.publicKey(), qr: QR, fiatAmount: o.fiatAmount ?? 50000, country: 'VN' });
async function toAwaiting(amount = 50000) { const r = await start({ fiatAmount: amount }); expect(r.state).toBe('awaiting_payment'); return r; }
async function toSubmitted(amount = 50000) { const r = await toAwaiting(amount); const v = S.viewOf(r); await S.submitSigned(CUST, r.id, sign(v.xdrToSign!)); return r.id; }
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await S.reconcileQrPayments(); };
const verifyCalls = () => provider.calls.filter((c) => c === 'verify').length; const placeCalls = () => provider.calls.filter((c) => c === 'placeOrder').length;

beforeAll(async () => {
  tdb = await startTestDb(); pool = tdb.pool; S = await import('../qrpay/service.js'); MockP = (await import('../qrpay/mock.js')).MockQrPayProvider;
}, 180_000);
afterAll(async () => { await tdb?.stop(); });
beforeEach(async () => {
  await pool.query('TRUNCATE nordstern.qr_payment_events, nordstern.qr_payments, nordstern.qr_payers, nordstern.audit_logs RESTART IDENTITY CASCADE');
  T = Date.parse('2026-12-12T10:00:00Z'); chain.clear(); submitCalls = 0; submitMode = 'ok'; onSubmit = undefined; horizonDown = false;
  provider = new MockP(); provider.now = clock; S.configureQrPay({ provider, horizon, now: clock }); await newPayer();
});

describe('happy path (webhooks never involved)', () => {
  it('quote -> order -> sign -> submit -> chain confirm -> verify -> processing -> completed; verify only after the ledger confirms', async () => {
    const r = await toAwaiting(); const v = S.viewOf(r);
    expect(v.xdrToSign).toBeTruthy(); expect(v.remainingSec).toBeGreaterThan(170); expect(r.order_expires_at!.getTime() - T).toBe(180_000);            // the provider's own expiry
    await S.submitSigned(CUST, r.id, sign(v.xdrToSign!)); expect((await row(r.id)).state).toBe('submitted'); expect(verifyCalls()).toBe(0);
    await S.reconcileQrPayments(); expect((await row(r.id)).state).toBe('onchain_confirmed'); expect(verifyCalls()).toBe(0);                          // confirmed on the ledger, provider not yet asked
    await S.reconcileQrPayments(); expect((await row(r.id)).state).toBe('processing'); expect(verifyCalls()).toBe(1);
    await S.reconcileQrPayments(); const done = await row(r.id); expect(done.state).toBe('completed'); expect(done.tx_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await events(r.id)).toEqual(expect.arrayContaining(['claimed', 'order_created', 'submitting', 'submitted', 'onchain_confirmed', 'verified', 'completed']));
  });
  it('a double tap / retry for the same QR + amount returns the payment already in progress (no second order)', async () => {
    const r = await toAwaiting(); const again = await start(); expect(again.id).toBe(r.id); expect(placeCalls()).toBe(1);
    await Promise.all([start(), start()]).catch(() => {}); expect(placeCalls()).toBeLessThanOrEqual(2); expect((await pool.query(`SELECT count(*)::int n FROM nordstern.qr_payments WHERE state='awaiting_payment'`)).rows[0].n).toBeLessThanOrEqual(2);
  });
  it('the database allows exactly one claim per (customer, quote)', async () => {
    const r = await toAwaiting();
    await expect(pool.query(`INSERT INTO nordstern.qr_payments (customer_id, provider, provider_user_id, payer_address, state, country, qr_hash, fiat_amount, fiat_currency, quote_id, quote_expires_at) VALUES ($1,'mock','u','G','order_requested','VN','h',1,'VND',$2,now())`, [CUST, r.quote_id])).rejects.toThrow(/duplicate key/);
  });
});

describe('expiry is the provider\'s, and short windows are refused', () => {
  it('a short provider quote is refused before any order is claimed', async () => {
    provider.b.quoteTtlSec = 30; await expect(start()).rejects.toMatchObject({ code: 'quote_too_short' }); expect(placeCalls()).toBe(0);
    expect((await pool.query('SELECT count(*)::int n FROM nordstern.qr_payments')).rows[0].n).toBe(0);
  });
  it('an order whose own expiry is too close (shorter than the quote) is rejected and never payable', async () => {
    provider.b.orderTtlSec = 20; await expect(start()).rejects.toMatchObject({ code: 'insufficient_time' });
    const r = (await pool.query('SELECT * FROM nordstern.qr_payments')).rows[0]; expect(r.state).toBe('rejected'); expect(S.viewOf(r).xdrToSign).toBeNull();
  });
  it('a long provider TTL is honoured exactly (no hardcoded 120/180)', async () => { provider.b.quoteTtlSec = 600; const r = await toAwaiting(); expect(r.order_expires_at!.getTime() - T).toBe(600_000); });
  it('the signing material disappears when too little time is left, and an expired order can never be submitted', async () => {
    const r = await toAwaiting(); adv(130); expect(S.viewOf(await row(r.id)).xdrToSign).toBeTruthy(); adv(10); expect(S.viewOf(await row(r.id)).xdrToSign).toBeNull();     // < minSigningSec left: no new signing
    const unsigned = (await row(r.id)).unsigned_xdr; adv(35); await expect(S.submitSigned(CUST, r.id, sign(unsigned))).rejects.toMatchObject({ code: 'expired' }); expect(submitCalls).toBe(0);   // < minSubmitSec left
    adv(10); await S.reconcileQrPayments(); expect((await row(r.id)).state).toBe('expired_unpaid');
    await expect(S.submitSigned(CUST, r.id, sign(unsigned))).rejects.toMatchObject({ code: 'invalid_state' });
  });
});

describe('a malicious provider order is never offered for signing', () => {
  it.each(['amount', 'memo', 'dest', 'asset', 'extra_op', 'maxTime'] as const)('tampered %s => rejected, not payable, nothing submitted', async (t) => {
    provider.b.tamper = t; await expect(start()).rejects.toMatchObject({ code: 'order_invalid' });
    const r = (await pool.query('SELECT * FROM nordstern.qr_payments')).rows[0]; expect(r.state).toBe('rejected'); expect(r.last_error).toMatch(/tx_validation/); expect(S.viewOf(r).xdrToSign).toBeNull(); expect(submitCalls).toBe(0);
  });
});

describe('uncertain order creation: never retried, recovered by reading', () => {
  it.each(['timeout_created', 'http500_created'] as const)('%s: the order exists, is found by its rounded expiry + amount, adopted for tracking and NOT paid; placeOrder ran exactly once', async (mode) => {
    provider.b.placeOrder = mode; const r = await start(); const fin = await row(r.id);
    expect(fin.state).toBe('failed_unpaid'); expect(fin.last_error).toBe('order_recovered_not_payable'); expect(fin.provider_order_id).toBe([...provider.orders.keys()][0]); expect(placeCalls()).toBe(1);
    await settle(5); expect(placeCalls()).toBe(1);                                                       // no reconcile loop ever re-places
  });
  it('timeout_lost (order never created): absence is NOT proof; only repeated COMPLETE scans after expiry + grace conclude, and placeOrder still ran once', async () => {
    provider.b.placeOrder = 'timeout_lost'; const r = await start(); expect((await row(r.id)).state).toBe('order_unknown');
    await settle(3); expect((await row(r.id)).state).toBe('order_unknown');
    adv(185); await S.reconcileQrPayments(); expect((await row(r.id)).recovery_scans).toBe(0);                      // quote expired, but inside the 60s grace: not counted
    adv(60); await S.reconcileQrPayments(); expect((await row(r.id)).recovery_scans).toBe(1); await S.reconcileQrPayments(); expect((await row(r.id)).recovery_scans).toBe(1);   // spaced scans only
    adv(31); await S.reconcileQrPayments(); expect((await row(r.id)).state).toBe('order_unknown'); expect((await row(r.id)).recovery_scans).toBe(2);
    adv(31); await S.reconcileQrPayments(); const f = await row(r.id); expect(f.state).toBe('failed_unpaid'); expect(f.last_error).toBe('order_not_created'); expect(placeCalls()).toBe(1);
  });
  it('DELAYED VISIBILITY: an order that appears in the list late (after empty scans) is still found and adopted, not written off', async () => {
    provider.b.placeOrder = 'timeout_created'; provider.b.listLagSec = 400; const r = await start(); expect((await row(r.id)).state).toBe('order_unknown');
    adv(250); await S.reconcileQrPayments(); adv(40); await S.reconcileQrPayments(); expect((await row(r.id)).state).toBe('order_unknown');            // still invisible and not yet conclusive
    adv(120); provider.b.listLagSec = 0; await S.reconcileQrPayments(); const f = await row(r.id); expect(f.state).toBe('failed_unpaid'); expect(f.last_error).toBe('order_recovered_not_payable');
  });
  it('PAGINATION: the match on a later page is found; a list that cannot be read to the end never concludes "not created"', async () => {
    provider.b.placeOrder = 'timeout_created'; const r = await start();
    const mine = [...provider.orders.values()][0]!; const userId = mine.userId;
    for (let i = 0; i < 60; i++) provider.orders.set(`filler-${i}`, { ...mine, id: `filler-${i}`, fiat: 1000 + i, createdAt: mine.createdAt + 1000 + i });                // 60 newer, different orders push ours to page 2
    await S.reconcileQrPayments(); const f = await row(r.id); expect(f.state).toBe('failed_unpaid'); expect(f.provider_order_id).toBe(mine.id); void userId;
    // incomplete scan: every page is full (ten full pages), the end is never reached
    await pool.query('TRUNCATE nordstern.qr_payments, nordstern.qr_payment_events CASCADE'); provider.orders.clear(); provider.b.placeOrder = 'timeout_lost'; adv(61);
    const r2 = await start(); const u = (await pool.query('SELECT provider_user_id FROM nordstern.qr_payers')).rows[0].provider_user_id;
    for (let i = 0; i < 600; i++) provider.orders.set(`full-${i}`, { id: `full-${i}`, userId: u, quoteId: `q${i}`, fiat: 7 + i, currency: 'VND', settlement: '1', createdAt: T + i, expiresAt: T + 999_999_000, status: 1, label: 'awaiting_deposit', memo: 'm', deposit: 'd', verifyCalls: 0 });
    adv(400); for (let i = 0; i < 6; i++) { await S.reconcileQrPayments(); adv(31); } expect((await row(r2.id)).state).toBe('order_unknown'); expect((await row(r2.id)).recovery_scans).toBe(0);
  });
  it('PROVIDER OUTAGE: unreadable lists never conclude anything; after 30 minutes a human decides', async () => {
    provider.b.placeOrder = 'timeout_lost'; provider.b.listFails = true; const r = await start(); adv(400); for (let i = 0; i < 5; i++) { await S.reconcileQrPayments(); adv(31); }
    expect((await row(r.id)).state).toBe('order_unknown'); expect((await row(r.id)).recovery_scans).toBe(0);
    adv(30 * 60); await S.reconcileQrPayments(); const f = await row(r.id); expect(f.state).toBe('needs_review'); expect(f.review_reason).toBe('order_unknown_unresolved');
  });
  it('409 (quote already consumed) is resolved by reading, not by re-placing', async () => {
    const q = await provider.quote({ userId: (await pool.query('SELECT provider_user_id FROM nordstern.qr_payers')).rows[0].provider_user_id, qr: QR, fiatAmount: 50000, country: 'VN', fromAddress: payer.publicKey() });
    const orig = provider.quote.bind(provider); provider.quote = async () => q; await provider.placeOrder(q.quoteId);       // someone (a lost earlier attempt) already consumed it
    const r = await start(); provider.quote = orig; expect((await row(r.id)).last_error).toBe('order_recovered_not_payable'); expect(placeCalls()).toBe(2);   // 1 direct + 1 that got the 409
  });
  it('AMBIGUOUS matches go to operator review: never guessed from amount/time alone', async () => {
    provider.b.placeOrder = 'timeout_created'; provider.b.listFails = true; const r = await start(); expect((await row(r.id)).state).toBe('order_unknown');   // cannot even read yet
    provider.b.listFails = false;
    const mine = [...provider.orders.values()][0]!; const twin = { ...mine, id: 'twin-order-0001' }; provider.orders.set(twin.id, twin);                      // another order with identical attributes
    await S.reconcileQrPayments(); const f = await row(r.id); expect(f.state).toBe('needs_review'); expect(f.review_reason).toBe('order_recovery_ambiguous'); expect(f.provider_order_id).toBeNull();
  });
  it('an order already attributed to another payment is never adopted twice', async () => {
    provider.b.placeOrder = 'timeout_created'; const a = await start(); expect((await row(a.id)).state).toBe('failed_unpaid'); adv(61);
    // a second payment, same user/amount, whose creation timed out and whose order does NOT exist
    provider.b.placeOrder = 'timeout_lost'; const b = await start(); await S.reconcileQrPayments(); expect((await row(b.id)).state).toBe('order_unknown');
    expect((await pool.query('SELECT count(*)::int n FROM nordstern.qr_payments WHERE provider_order_id IS NOT NULL')).rows[0].n).toBe(1);
  });
  it('while a creation is unresolved, a second payment cannot be started', async () => {
    provider.b.placeOrder = 'timeout_lost'; await start(); provider.b.placeOrder = 'ok'; await expect(start()).rejects.toMatchObject({ code: 'payment_unresolved' });
  });
  it('a stale claim (crash between claim and provider call) is treated as ambiguous, never re-placed', async () => {
    const { rows } = await pool.query(`SELECT provider_user_id FROM nordstern.qr_payers`);
    const id = (await pool.query(`INSERT INTO nordstern.qr_payments (customer_id, provider, provider_user_id, payer_address, state, country, qr_hash, fiat_amount, fiat_currency, quote_id, quote_expires_at, claimed_at)
      VALUES ($1,'mock',$2,$3,'order_requested','VN','h',50000,'VND','crashed-quote',$4,$5) RETURNING id`, [CUST, rows[0].provider_user_id, payer.publicKey(), new Date(T + 150_000), new Date(T - 60_000)])).rows[0].id;
    await S.reconcileQrPayments(); expect((await row(id)).state).toBe('order_unknown'); expect(placeCalls()).toBe(0);
  });
});

describe('rate limits', () => {
  it('provider 429 => failed_unpaid (not executed), back-off recorded, retry hint surfaced', async () => {
    provider.b.placeOrder = 'rate_limited'; await expect(start()).rejects.toMatchObject({ code: 'rate_limited', retryAfterSec: 12 });
    expect((await pool.query('SELECT state, last_error FROM nordstern.qr_payments')).rows[0]).toMatchObject({ state: 'failed_unpaid', last_error: 'provider_rate_limited' });
    provider.b.placeOrder = 'ok'; await expect(start()).rejects.toMatchObject({ code: 'rate_limited' }); expect(placeCalls()).toBe(1);            // blocked locally until the hint elapses
    adv(13); expect((await start()).state).toBe('awaiting_payment');
  });
  it('stays under the provider velocity limit locally (3 per minute)', async () => {
    for (let i = 0; i < 3; i++) { const r = await start(); await pool.query(`UPDATE nordstern.qr_payments SET state='expired_unpaid' WHERE id=$1`, [r.id]); }
    await expect(start()).rejects.toMatchObject({ code: 'rate_limited' }); expect(placeCalls()).toBe(3); adv(61); expect((await start()).state).toBe('awaiting_payment');
  });
});

describe('submission', () => {
  it('re-validates the signed XDR: tampered, wrong signer, unsigned and foreign-customer submissions never reach Horizon', async () => {
    const r = await toAwaiting(); const x = r.unsigned_xdr!;
    await expect(S.submitSigned(CUST, r.id, x)).rejects.toMatchObject({ code: 'tx_invalid' });                                    // unsigned
    await expect(S.submitSigned(CUST, r.id, sign(x, Keypair.random()))).rejects.toMatchObject({ code: 'tx_invalid' });             // wrong signer
    const t = TransactionBuilder.fromXDR(x, Networks.TESTNET) as Transaction; const alt = TransactionBuilder.cloneFrom(t, { fee: '200', networkPassphrase: Networks.TESTNET }).build(); alt.sign(payer);
    await expect(S.submitSigned(CUST, r.id, alt.toXDR())).rejects.toMatchObject({ code: 'tx_invalid' });                          // not the offered transaction
    await expect(S.submitSigned(OTHER, r.id, sign(x))).rejects.toMatchObject({ code: 'not_found' }); expect(submitCalls).toBe(0); expect((await row(r.id)).state).toBe('awaiting_payment');
  });
  it('the hash is persisted BEFORE Horizon is called, and concurrent submissions send exactly once', async () => {
    const r = await toAwaiting(); const x = sign(r.unsigned_xdr!); let seenHash: string | null = null;
    onSubmit = async () => { seenHash = (await row(r.id)).tx_hash; await new Promise((res) => setTimeout(res, 50)); };
    let arrived = 0; let release!: () => void; const gate = new Promise<void>((res) => { release = res; });
    S._hooks.afterLoad = async () => { if (++arrived === 5) release(); await gate; };            // all five have READ awaiting_payment before any transitions
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map(() => S.submitSigned(CUST, r.id, x))); S._hooks.afterLoad = undefined;
    expect(submitCalls).toBe(1); expect(seenHash).toMatch(/^[0-9a-f]{64}$/); expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  });
  it('ambiguous submission that DID land: resolved by hash lookup, never resubmitted', async () => {
    submitMode = 'ambiguous_applied'; const id = await toSubmitted(); expect((await row(id)).state).toBe('submit_unknown');
    await S.reconcileQrPayments(); expect((await row(id)).state).toBe('onchain_confirmed'); expect(submitCalls).toBe(1);
  });
  it('ambiguous submission that did NOT land: waits for the time bounds to pass, then fails unpaid (no resubmission)', async () => {
    submitMode = 'ambiguous_lost'; const id = await toSubmitted(); await settle(2); expect((await row(id)).state).toBe('submit_unknown');
    adv(200); await S.reconcileQrPayments(); expect((await row(id)).state).toBe('submit_unknown'); adv(15); await S.reconcileQrPayments();   // expiry + 30s grace
    const f = await row(id); expect(f.state).toBe('failed_unpaid'); expect(f.last_error).toBe('tx_never_landed'); expect(submitCalls).toBe(1);
  });
  it('a definitive rejection that is already on the ledger counts as submitted; one that is not fails unpaid', async () => {
    submitMode = 'reject_after_apply'; const a = await toSubmitted(); expect((await row(a)).state).toBe('submitted');
    submitMode = 'reject'; adv(61); const b = await toSubmitted(60000); const f = await row(b); expect(f.state).toBe('failed_unpaid'); expect(f.last_error).toMatch(/submit_rejected/);
  });
  it('a crash mid-submission (row stuck in submitting) is resolved by the reconciler', async () => {
    const id = await toSubmitted(); await pool.query(`UPDATE nordstern.qr_payments SET state='submitting', updated_at=$2 WHERE id=$1`, [id, new Date(T - 120_000)]);
    await S.reconcileQrPayments(); expect((await row(id)).state).toBe('submit_unknown'); await S.reconcileQrPayments(); expect((await row(id)).state).toBe('onchain_confirmed'); expect(submitCalls).toBe(1);
  });
});

describe('the provider is asked to verify only after the ledger shows the exact payment', () => {
  it('Horizon unreachable / transaction not yet visible: no verify', async () => {
    const id = await toSubmitted(); horizonDown = true; await settle(3); expect(verifyCalls()).toBe(0); expect((await row(id)).state).toBe('submitted'); horizonDown = false; await settle(2); expect(verifyCalls()).toBe(1);
  });
  it('a successful on-chain transaction that is NOT the expected payment => review, verify never called (a failed verify is terminal at the provider)', async () => {
    submitMode = 'ambiguous_lost'; const id = await toSubmitted(); const r = await row(id);
    const tx = TransactionBuilder.fromXDR(r.signed_xdr, Networks.TESTNET) as Transaction; const l = record(tx); l.amount = '2.0000000';              // lands, but the amount differs on the ledger
    await S.reconcileQrPayments(); const f = await row(id); expect(f.state).toBe('needs_review'); expect(f.review_reason).toBe('onchain_mismatch'); expect(verifyCalls()).toBe(0);
  });
  it('a payment that landed AFTER the provider expiry is not auto-verified', async () => {
    submitMode = 'ambiguous_lost'; const id = await toSubmitted(); const r = await row(id); record(TransactionBuilder.fromXDR(r.signed_xdr, Networks.TESTNET) as Transaction, T + 400_000);
    await S.reconcileQrPayments(); expect((await row(id)).review_reason).toBe('late_payment_onchain'); expect(verifyCalls()).toBe(0);
  });
  it('a failed on-chain transaction moved no funds => failed_unpaid', async () => {
    submitMode = 'ambiguous_lost'; const id = await toSubmitted(); const r = await row(id); record(TransactionBuilder.fromXDR(r.signed_xdr, Networks.TESTNET) as Transaction, T, false);
    await S.reconcileQrPayments(); const f = await row(id); expect(f.state).toBe('failed_unpaid'); expect(f.last_error).toBe('tx_failed_onchain'); expect(verifyCalls()).toBe(0);
  });
  it('verify pending (0) is retried with back-off and then succeeds; never more than one concurrent verify', async () => {
    provider.b.verify = 'pending'; provider.b.pendingVerifies = 2; const id = await toSubmitted(); await S.reconcileQrPayments();
    await Promise.all([S.reconcileQrPayments(), S.reconcileQrPayments(), S.reconcileQrPayments()]); expect(verifyCalls()).toBe(1); expect((await row(id)).state).toBe('onchain_confirmed');
    adv(6); await S.reconcileQrPayments(); adv(11); await S.reconcileQrPayments(); expect(verifyCalls()).toBe(3); expect((await row(id)).state).toBe('processing');
  });
  it('verify pending forever => review after 10 attempts', async () => {
    provider.b.verify = 'pending'; provider.b.pendingVerifies = 99; const id = await toSubmitted(); await S.reconcileQrPayments();
    for (let i = 0; i < 12; i++) { adv(60); await S.reconcileQrPayments(); } expect((await row(id)).review_reason).toBe('verify_pending_timeout');
  });
  it('verify timeout (outcome unknown) is resolved by reading the order, then retried safely', async () => {
    provider.b.verify = 'timeout'; const id = await toSubmitted(); await S.reconcileQrPayments(); await S.reconcileQrPayments(); expect((await row(id)).state).toBe('verifying');
    provider.b.verify = undefined; adv(11); await S.reconcileQrPayments(); expect((await row(id)).state).toBe('onchain_confirmed'); await S.reconcileQrPayments(); expect((await row(id)).state).toBe('processing');
  });
  it('verify 409 (already advanced) => processing, and a double reconcile verifies once', async () => {
    const id = await toSubmitted(); await S.reconcileQrPayments(); provider.b.verify = 'conflict'; await S.reconcileQrPayments(); expect((await row(id)).state).toBe('processing');
  });
});

describe('funds sent but the provider did not settle (honest wording, never an automatic refund promise)', () => {
  it('provider verify failure => needs_review with funds at risk wording', async () => {
    provider.b.verify = 'fail'; const id = await toSubmitted(); await settle(3); const f = await row(id); expect(f.state).toBe('needs_review'); expect(f.review_reason).toBe('funds_sent_provider_failed');
    const v = S.viewOf(f); expect(v.fundsAtRisk).toBe(true); expect(v.message).toMatch(/may not be recoverable/i); expect(v.message).toMatch(/cannot promise a refund/i); expect(v.message).not.toMatch(/will be refunded|automatic(ally)? refund|we will refund/i);
  });
  it.each(['fail', 'expire'] as const)('provider settles as %s after a verified payment => review', async (m) => {
    provider.b.settle = m; const id = await toSubmitted(); await settle(4); const f = await row(id); expect(f.state).toBe('needs_review'); expect(f.review_reason).toBe('funds_sent_provider_failed');
  });
  it('a payment still processing stays processing (polling only)', async () => { provider.b.settle = 'stay_processing'; const id = await toSubmitted(); await settle(5); expect((await row(id)).state).toBe('processing'); });
  it('every state has non-promising customer wording', () => {
    for (const st of ['order_requested', 'order_unknown', 'awaiting_payment', 'submitting', 'submitted', 'submit_unknown', 'onchain_confirmed', 'verifying', 'processing', 'completed', 'failed_unpaid', 'expired_unpaid', 'rejected', 'needs_review', 'resolved']) {
      const v = S.viewOf({ id: 'abcdef12-0000-0000-0000-000000000000', state: st, fiat_amount: '1', fiat_currency: 'VND', settlement_amount: '1', beneficiary: null, order_expires_at: null, tx_hash: st === 'needs_review' ? 'h' : null, unsigned_xdr: null } as any);
      expect(v.message, st).not.toMatch(/will be refunded|automatic(ally)? refund|guarantee/i);
    }
  });
});

describe('operator review', () => {
  async function reviewRow() { provider.b.verify = 'fail'; const id = await toSubmitted(); await settle(3); return id; }
  it('owner/admin with a reason and a note; audited; resolves once', async () => {
    const id = await reviewRow(); const base = { decision: 'refunded_externally' as const, reason: 'support_ticket', note: 'Gaian support refunded off platform' };
    await expect(S.resolveReview(id, { ...base, actor: { id: 'm', role: 'member' } })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(S.resolveReview(id, { ...base, note: 'short', actor: { id: 'o', role: 'owner' } })).rejects.toMatchObject({ code: 'invalid' });
    await S.resolveReview(id, { ...base, actor: { id: 'o', role: 'owner' } }); const f = await row(id); expect(f).toMatchObject({ state: 'resolved', review_resolution: 'refunded_externally', resolved_by: 'o' });
    expect((await pool.query(`SELECT action FROM nordstern.audit_logs`)).rows.map((r) => r.action)).toEqual(['qrpay.review.resolved']);
    await expect(S.resolveReview(id, { ...base, actor: { id: 'o', role: 'owner' } })).rejects.toMatchObject({ code: 'not_open' });
    expect((await S.listReviews()).length).toBe(0);
  });
});

describe('customer isolation', () => {
  it('a customer can only read their own payments', async () => {
    await newPayer(OTHER).catch(() => {}); const r = await toAwaiting();
    await expect(S.getForCustomer(OTHER, r.id)).rejects.toMatchObject({ code: 'not_found' }); expect((await S.listForCustomer(OTHER)).length).toBe(0); expect((await S.listForCustomer(CUST)).length).toBe(1);
  });
});

describe('testnet-only fence', () => {
  it('refuses anything that is not testnet / the sandbox / the testnet issuer', async () => {
    const { assertTestnetOnly, qrpayConfig, TESTNET_USDC_ISSUER } = await import('../qrpay/config.js'); const c = qrpayConfig();
    expect(() => assertTestnetOnly(c)).not.toThrow();
    expect(() => assertTestnetOnly({ ...c, passphrase: Networks.PUBLIC })).toThrow(/testnet/);
    expect(() => assertTestnetOnly({ ...c, horizonUrl: 'https://horizon.stellar.org' })).toThrow(/testnet/);
    expect(() => assertTestnetOnly({ ...c, usdcIssuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN' })).toThrow(/issuer/);
    expect(() => assertTestnetOnly({ ...c, provider: 'gaian', gaianBaseUrl: 'https://api.gaian.network' })).toThrow(/sandbox/); void TESTNET_USDC_ISSUER;
  });
});

describe('several server instances and restarts', () => {
  it('concurrent reconcile passes never double-verify, double-submit or double-advance (leases + conditional updates)', async () => {
    const id = await toSubmitted(); await S.reconcileQrPayments();                       // -> onchain_confirmed
    await Promise.all(Array.from({ length: 8 }, () => S.reconcileQrPayments())); expect(verifyCalls()).toBe(1); expect(['processing', 'completed']).toContain((await row(id)).state); expect(submitCalls).toBe(1);
  });
  it('a row leased by a crashed worker is picked up again once the lease expires, not before', async () => {
    const id = await toSubmitted(); await pool.query(`UPDATE nordstern.qr_payments SET lease_until=$2 WHERE id=$1`, [id, new Date(T + 60_000)]);
    await S.reconcileQrPayments(); expect((await row(id)).state).toBe('submitted');                    // leased by "another instance"
    adv(61); await S.reconcileQrPayments(); expect((await row(id)).state).toBe('onchain_confirmed');
    expect((await row(id)).lease_until).toBeNull();
  });
  it('a restart in the middle of any state resumes correctly (state is only in Postgres)', async () => {
    const id = await toSubmitted(); S.configureQrPay({ provider, horizon, now: clock });          // "new process": same DB, fresh dependencies
    await settle(5); expect((await row(id)).state).toBe('completed'); expect(verifyCalls()).toBe(1);
  });
  it('rate limits hold across concurrent starts (the limit check is inside the per-customer lock)', async () => {
    const amounts = [10000, 20000, 30000, 40000, 50000, 60000, 70000, 80000]; await S.ensurePayer({ customerId: CUST, address: payer.publicKey() });
    const res = await Promise.allSettled(amounts.map((a) => start({ fiatAmount: a })));
    const claimed = (await pool.query(`SELECT count(*)::int n FROM nordstern.qr_payments`)).rows[0].n; expect(claimed).toBeLessThanOrEqual(3); expect(placeCalls()).toBeLessThanOrEqual(3);
    expect(res.filter((r) => r.status === 'rejected').length).toBeGreaterThanOrEqual(5);
  });
  it('a concurrent double start for the same QR+amount yields ONE live order', async () => {
    const res = await Promise.allSettled([start(), start(), start(), start()]); const ids = new Set(res.filter((r) => r.status === 'fulfilled').map((r) => (r as PromiseFulfilledResult<any>).value.id));
    expect(ids.size).toBe(1); expect(placeCalls()).toBe(1);
  });
});

describe('what the customer is shown', () => {
  it('exact USDC, destination, fees, rate, payment window and the terms a client re-validates; nothing payable once the window is too short', async () => {
    const r = await toAwaiting(); const v = S.viewOf(r);
    expect(v).toMatchObject({ usdcAmount: r.settlement_amount, fiatAmount: expect.stringMatching(/^50000/), fiatCurrency: 'VND', exchangeRate: '25805.0000', canPay: true });
    expect(v.destination).toMatchObject({ beneficiary: 'MOCK BENEFICIARY', bank: 'MOCK BANK', accountMasked: '••••0018', country: 'VN' }); expect(v.fees?.note).toMatch(/includes these fees/i);
    expect(v.terms).toMatchObject({ depositAddress: r.deposit_address, memo: r.memo, network: 'testnet', usdcIssuer: expect.stringMatching(/^GBBD47/) }); expect(v.payBy).toBe(r.order_expires_at!.toISOString());
    adv(139); const low = S.viewOf(await row(r.id)); expect(low.canPay).toBe(false); expect(low.xdrToSign).toBeNull(); expect(low.message).toMatch(/about to expire|expired/i); expect(low.message).toMatch(/new quote/i);
    adv(60); const gone = S.viewOf(await row(r.id)); expect(gone.canPay).toBe(false); expect(gone.message).toMatch(/Do not pay/i);
  });
});

describe('signed transaction integrity', () => {
  it('any change to the approved body (memo, sequence, timebounds, op) changes the hash and is refused; a signature copied from another transaction is invalid', async () => {
    const r = await toAwaiting(); const t0 = TransactionBuilder.fromXDR(r.unsigned_xdr!, Networks.TESTNET) as Transaction;
    const clone = (mut: (b: TransactionBuilder) => void) => { const b = TransactionBuilder.cloneFrom(t0, { fee: t0.fee, networkPassphrase: Networks.TESTNET, ...({ timebounds: { minTime: 0, maxTime: Number((t0.timeBounds as any).maxTime) - 7 } } as object) } as any); mut(b); const t = b.build(); t.sign(payer); return t.toXDR(); };
    await expect(S.submitSigned(CUST, r.id, clone(() => {}))).rejects.toMatchObject({ code: 'tx_invalid' });
    const other = TransactionBuilder.cloneFrom(t0, { fee: '101', networkPassphrase: Networks.TESTNET }).build(); other.sign(payer);                   // valid signature over a DIFFERENT body
    const grafted = TransactionBuilder.fromXDR(r.unsigned_xdr!, Networks.TESTNET) as Transaction; grafted.signatures.push(other.signatures[0]!);
    await expect(S.submitSigned(CUST, r.id, grafted.toXDR())).rejects.toMatchObject({ code: 'tx_invalid' });
    expect(submitCalls).toBe(0); expect((await row(r.id)).state).toBe('awaiting_payment');
    await S.submitSigned(CUST, r.id, sign(r.unsigned_xdr!)); expect(submitCalls).toBe(1);                                                                    // the faithful one goes through
  });
});
