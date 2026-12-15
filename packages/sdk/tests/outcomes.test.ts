import { Keypair, TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type TrustlineSummary, AbortedError, DuplicatePaymentError, InvalidParameterError, OutcomeUnknownError, PaymentFailedError, UnsupportedAssetError, stellarAsset,
} from '../src/index.js';
import { ISSUER, OTHER_ISSUER } from './_fixtures.js';
import { TESTNET, keypairWallet } from './_sep10.js';
import { ANCHOR_ACCOUNT, USDC, acct, sepWorld } from './_sep24.js';

const target = { id: 'tx1', asset: USDC, requestedAmount: '10' };
type World = Awaited<ReturnType<typeof sepWorld>>;
const pay = (x: World, o: Record<string, unknown> = {}) => x.ns.withdrawals.pay(x.session, target, { wallet: x.wallet, ...o });
const err = async (p: Promise<unknown>) => (await p.then(() => undefined, (e) => e)) as any;
afterEach(() => { vi.useRealTimers(); });

describe('duplicate submission is prevented', () => {
  it('a repeat call after success replays the receipt: no new prompt, no new submit', async () => {
    const x = await sepWorld();
    const r1 = await pay(x);
    const r2 = await pay(x);
    expect(r2).toEqual(r1);
    expect(x.w.calls.sign).toBe(1);
    expect(x.chain.submits).toHaveLength(1);
  });
  it('concurrent calls share ONE wallet prompt and ONE submission', async () => {
    const x = await sepWorld();
    const [a, b, c] = await Promise.all([pay(x), pay(x), pay(x)]);
    expect(a).toEqual(b); expect(b).toEqual(c);
    expect(x.w.calls.sign).toBe(1);
    expect(x.chain.submits).toHaveLength(1);
  });
  it('different anchor transactions are independent', async () => {
    const x = await sepWorld();
    await pay(x);
    x.state.tx = { ...(x.state.tx as object), id: 'tx2' };
    await x.ns.withdrawals.pay(x.session, { ...target, id: 'tx2' }, { wallet: x.wallet });
    expect(x.chain.submits).toHaveLength(2);
  });
  it('the HTTP layer never resubmits on its own, even with retries enabled', async () => {
    const x = await sepWorld({ maxRetries: 3 });
    x.chain.submitMode = 'http504_applied';
    await pay(x);
    expect(x.chain.submits).toHaveLength(1);           // the 504 was resolved by LOOKING UP the hash, not by posting again
  });
});

describe('uncertain outcomes are resolved explicitly, never guessed', () => {
  it.each(['drop_applied', 'http504_applied'] as const)('response lost but the network applied it (%s) → confirmed by hash lookup, exactly one submit', async (mode) => {
    const x = await sepWorld();
    x.chain.submitMode = mode;
    const r = await pay(x);
    expect(r.hash).toBe(x.chain.submits[0]);
    expect(x.chain.submits).toHaveLength(1);
    expect(x.chain.lookups).toBeGreaterThan(0);
  });
  it('tx_bad_seq for a transaction that WAS applied (a repeat) resolves to the receipt, not a failure', async () => {
    const x = await sepWorld();
    x.chain.submitMode = 'bad_seq_applied';
    await expect(pay(x)).resolves.toMatchObject({ hash: expect.any(String) });
  });
  it('tx_bad_seq for one that was NOT applied is a definite rejection', async () => {
    const x = await sepWorld();
    x.chain.submitMode = { reject: { tx: 'tx_bad_seq' } };
    const e = await err(pay(x));
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('rejected'); expect(e.message).toMatch(/tx_bad_seq/);
  });
  it('a definite network rejection is a PaymentFailedError with the result codes, and a retry is allowed', async () => {
    const x = await sepWorld();
    x.chain.submitMode = { reject: { tx: 'tx_failed', ops: ['op_underfunded'] } };
    const e = await err(pay(x));
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.message).toMatch(/op_underfunded/);
    expect(x.chain.submits).toHaveLength(1);
    x.chain.submitMode = 'ok';
    await expect(pay(x)).resolves.toHaveProperty('hash');
    expect(x.chain.submits).toHaveLength(2);
  });
  it('included-but-failed on chain (found via lookup) is definitive: fee spent, payment not made', async () => {
    const x = await sepWorld();
    x.chain.submitMode = 'drop_applied_failed';
    const e = await err(pay(x));
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('failed_on_chain');
  });
  it('lost response and NOT (yet) applied: after the soft limit the answer is UNKNOWN, never "failed" — failure is only concluded after expiry', async () => {
    const x = await sepWorld();
    x.chain.submitMode = 'http504';
    const t0 = x.clock.t;
    const e = await err(pay(x));
    expect(e).toBeInstanceOf(OutcomeUnknownError);                   // not PaymentFailedError: it could still be applied
    expect(x.clock.t - t0).toBeGreaterThanOrEqual(90_000); expect(x.clock.t - t0).toBeLessThan(120_000);   // bounded by the soft limit, not the 5-minute validity
    expect(await err(x.ns.withdrawals.recheck(x.session, 'tx1'))).toBeInstanceOf(OutcomeUnknownError);   // still before expiry: still unknown
    x.clock.t += 300_000;                                            // the transaction's validity window passes unapplied
    const failed = await err(x.ns.withdrawals.recheck(x.session, 'tx1'));
    expect(failed).toBeInstanceOf(PaymentFailedError); expect(failed.reason).toBe('expired');
    x.chain.submitMode = 'ok';
    await expect(pay(x)).resolves.toHaveProperty('hash');            // and only NOW is a fresh attempt allowed
    expect(x.chain.submits).toHaveLength(2);
  });
  it('resolveTimeoutMs tunes the soft limit (Infinity = wait out the whole validity window, then conclude failure)', async () => {
    const quick = await sepWorld();
    quick.chain.submitMode = 'http504';
    const t0 = quick.clock.t;
    expect(await err(pay(quick, { resolveTimeoutMs: 5_000 }))).toBeInstanceOf(OutcomeUnknownError);
    expect(quick.clock.t - t0).toBeLessThan(10_000);
    const patient = await sepWorld();
    patient.chain.submitMode = 'http504';
    const t1 = patient.clock.t;
    const e = await err(pay(patient, { resolveTimeoutMs: Infinity }));
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('expired');
    expect(patient.clock.t - t1).toBeGreaterThan(300_000);
  });
  it('if lookups themselves keep failing → OutcomeUnknownError with the hash; paying again is REFUSED until resolved', async () => {
    const x = await sepWorld();
    x.chain.submitMode = 'drop';
    x.chain.lookupFailures = 1_000_000;                             // Horizon read API is down
    const e = await err(pay(x));
    expect(e).toBeInstanceOf(OutcomeUnknownError);
    expect(e.hash).toBe(x.chain.submits[0]);
    expect(e.message).toMatch(/Do NOT pay again/);
    const signs = x.w.calls.sign, submits = x.chain.submits.length;
    const again = await err(pay(x));
    expect(again).toBeInstanceOf(DuplicatePaymentError);
    expect(again.hash).toBe(e.hash);
    expect(x.w.calls.sign).toBe(signs);                             // refused BEFORE asking the wallet
    expect(x.chain.submits).toHaveLength(submits);
  });
  it('recheck(): still down → still unknown; recovered and it WAS applied → confirmed, and pay() then replays it', async () => {
    const x = await sepWorld();
    x.chain.submitMode = 'drop'; x.chain.lookupFailures = 1_000_000;
    const unknown = await err(pay(x));
    expect(await err(x.ns.withdrawals.recheck(x.session, 'tx1'))).toBeInstanceOf(OutcomeUnknownError);
    x.chain.lookupFailures = 0;
    x.chain.applied.set(unknown.hash, { successful: true, ledger: 4242 });   // it had landed all along
    const r = await x.ns.withdrawals.recheck(x.session, 'tx1');
    expect(r).toEqual({ hash: unknown.hash, ledger: 4242 });
    expect(await pay(x)).toEqual(r);
    expect(x.chain.submits).toHaveLength(1);
  });
  it('recheck(): recovered and it was NOT applied and has expired → definitive failure, a new attempt is then allowed', async () => {
    const x = await sepWorld();
    x.chain.submitMode = 'drop'; x.chain.lookupFailures = 1_000_000;
    await err(pay(x));
    x.chain.lookupFailures = 0;
    x.clock.t += 400_000;                                            // past the transaction's expiry + grace
    const e = await err(x.ns.withdrawals.recheck(x.session, 'tx1'));
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('expired');
    x.chain.submitMode = 'ok';
    await expect(pay(x)).resolves.toHaveProperty('hash');
  });
  it('recheck() on something this client never paid is an error, not a guess', async () => {
    const x = await sepWorld();
    await expect(x.ns.withdrawals.recheck(x.session, 'never')).rejects.toBeInstanceOf(InvalidParameterError);
  });
  it('checkPayment(hash): confirmed / failed_on_chain / not_found (and not_found is not proof of failure)', async () => {
    const x = await sepWorld();
    const h = (c: string) => c.repeat(64);
    x.chain.applied.set(h('a'), { successful: true, ledger: 7 }); x.chain.applied.set(h('b'), { successful: false, ledger: 8 });
    expect(await x.ns.withdrawals.checkPayment(h('a'))).toEqual({ status: 'confirmed', receipt: { hash: h('a'), ledger: 7 } });
    expect(await x.ns.withdrawals.checkPayment(h('b'))).toEqual({ status: 'failed_on_chain' });
    expect(await x.ns.withdrawals.checkPayment(h('c'))).toEqual({ status: 'not_found' });
    await expect(x.ns.withdrawals.checkPayment('xyz')).rejects.toBeInstanceOf(InvalidParameterError);
  });
});

describe('cancellation', () => {
  it('abort while the wallet is signing: nothing was sent, the record is cleared, and a later attempt works', async () => {
    const x = await sepWorld();
    const hung = keypairWallet(x.user, { hang: true });
    const ac = new AbortController();
    const p = x.ns.withdrawals.pay(x.session, target, { wallet: hung.wallet, signal: ac.signal });
    await vi.waitFor(() => expect(hung.calls.sign).toBe(1));
    ac.abort();
    expect(await err(p)).toBeInstanceOf(AbortedError);
    expect(x.chain.submits).toEqual([]);
    await expect(pay(x)).resolves.toHaveProperty('hash');
  });
  it('abort AFTER submission began: the outcome is reported as UNKNOWN (with the hash), never as a clean cancel', async () => {
    const x = await sepWorld();
    x.chain.submitMode = 'hang';
    const ac = new AbortController();
    const p = pay(x, { signal: ac.signal });
    await vi.waitFor(() => expect(x.chain.submits).toHaveLength(1));
    ac.abort();
    const e = await err(p);
    expect(e).toBeInstanceOf(OutcomeUnknownError);
    expect(e.hash).toBe(x.chain.submits[0]);
    expect(await err(pay(x))).toBeInstanceOf(DuplicatePaymentError);   // and it cannot be paid twice
  });
  it('a wallet that never signs is abandoned before the transaction expires; nothing is sent', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const x = await sepWorld();
    const hung = keypairWallet(x.user, { hang: true });
    const p = err(x.ns.withdrawals.pay(x.session, target, { wallet: hung.wallet }));
    await vi.advanceTimersByTimeAsync(285_000);
    const e = await p;
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('expired');
    expect(x.chain.submits).toEqual([]);
  });
});

describe('trustlines (deposits need one before the anchor can send)', () => {
  it('canReceive reports account / trustline state', async () => {
    const x = await sepWorld();
    expect(await x.ns.deposits.canReceive(x.session, USDC)).toEqual({ accountExists: true, hasTrustline: true, authorized: true });
    x.chain.accounts.set(x.user.publicKey(), acct({ sequence: '1', subentry_count: 0, native: '5.0000000' }));
    expect(await x.ns.deposits.canReceive(x.session, USDC)).toEqual({ accountExists: true, hasTrustline: false, authorized: false });
    x.chain.accounts.delete(x.user.publicKey());
    expect(await x.ns.deposits.canReceive(x.session, USDC)).toEqual({ accountExists: false, hasTrustline: false, authorized: false });
  });
  it('already trusted → no prompt, no submit', async () => {
    const x = await sepWorld();
    expect(await x.ns.deposits.addTrustline(x.session, USDC, { wallet: x.wallet })).toEqual({ status: 'already_trusted' });
    expect(x.w.calls.sign).toBe(0); expect(x.chain.submits).toEqual([]);
  });
  it('adds one: the wallet signs a locally built changeTrust for exactly this asset', async () => {
    const x = await sepWorld();
    x.chain.accounts.set(x.user.publicKey(), acct({ sequence: '700', subentry_count: 0, native: '5.0000000' }));
    let seen: Transaction | undefined;
    const w = keypairWallet(x.user, { onSign: (xdr) => { seen = TransactionBuilder.fromXDR(xdr, TESTNET) as Transaction; } });
    const approve = vi.fn((_s: TrustlineSummary) => true);
    const r = await x.ns.deposits.addTrustline(x.session, USDC, { wallet: w.wallet, approve });
    expect(r).toMatchObject({ status: 'added', hash: x.chain.submits[0] });
    const op = seen!.operations[0] as any;
    expect(seen!.operations).toHaveLength(1);
    expect(op.type).toBe('changeTrust'); expect(op.line.code).toBe('USDC'); expect(op.line.issuer).toBe(ISSUER);
    expect(seen!.sequence).toBe('701');
    expect(approve.mock.calls[0]![0]).toMatchObject({ kind: 'trustline', reserveXlm: '0.5' });
  });
  it('not enough free XLM for the 0.5 reserve, missing account, declined, and unsupported asset → nothing is signed', async () => {
    const x = await sepWorld();
    x.chain.accounts.set(x.user.publicKey(), acct({ sequence: '1', subentry_count: 0, native: '1.2000000' }));   // 1.0 reserve + 0.2 free
    expect((await err(x.ns.deposits.addTrustline(x.session, USDC, { wallet: x.wallet }))).reason).toBe('insufficient_xlm');
    x.chain.accounts.set(x.user.publicKey(), acct({ sequence: '1', subentry_count: 0, native: '5.0000000' }));
    expect((await err(x.ns.deposits.addTrustline(x.session, USDC, { wallet: x.wallet, approve: () => false }))).reason).toBe('declined');
    x.chain.accounts.delete(x.user.publicKey());
    expect((await err(x.ns.deposits.addTrustline(x.session, USDC, { wallet: x.wallet }))).reason).toBe('account_not_found');
    expect(await err(x.ns.deposits.addTrustline(x.session, stellarAsset('USDC', OTHER_ISSUER), { wallet: x.wallet }))).toBeInstanceOf(UnsupportedAssetError);
    expect(x.w.calls.sign).toBe(0); expect(x.chain.submits).toEqual([]);
  });
  it('a wallet that signs a trustline for a DIFFERENT asset is refused', async () => {
    const x = await sepWorld();
    x.chain.accounts.set(x.user.publicKey(), acct({ sequence: '700', subentry_count: 0, native: '5.0000000' }));
    const { Account, Asset, Operation } = await import('@stellar/stellar-sdk');
    const w = keypairWallet(x.user, { transform: (_s, original) => {
      const o = TransactionBuilder.fromXDR(original, TESTNET) as Transaction;
      const t = new TransactionBuilder(new Account(o.source, '700'), { fee: o.fee, networkPassphrase: TESTNET, timebounds: { minTime: 0, maxTime: Number(o.timeBounds!.maxTime) } })
        .addOperation(Operation.changeTrust({ asset: new Asset('USDC', Keypair.random().publicKey()) })).build();
      t.sign(x.user); return t.toXDR();
    } });
    const e = await err(x.ns.deposits.addTrustline(x.session, USDC, { wallet: w.wallet }));
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('tampered_signature');
    expect(x.chain.submits).toEqual([]);
  });
});

void ANCHOR_ACCOUNT;
