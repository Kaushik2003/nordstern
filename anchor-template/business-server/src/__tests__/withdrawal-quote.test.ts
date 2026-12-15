import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from './_harness.js';
import { PayoutNotSentError, PayoutOutcomeUnknownError } from '../adapters/payout/PayoutProvider.js';

// ─── Withdrawal rate lock (R4): financial edge cases on REAL Postgres ───────────────
// Real withdrawalQuotes.ts + poller.ts + migrations. Stubbed: the chain scan (stellar.js), the Anchor Platform, the PSP.

const h = vi.hoisted(() => ({ ingest: vi.fn(), disburse: vi.fn(), pstatus: vi.fn(), patch: vi.fn(), fetchTx: vi.fn(), list: vi.fn(), quote: vi.fn() }));
vi.mock('../stellar.js', () => ({ generateMemo: (id: string) => id.replace(/-/g, '').slice(0, 8).toUpperCase() }));
// The Horizon walk itself is tested in treasury-ledger.test.ts; here payments are placed straight into the ledger table.
vi.mock('../treasuryLedger.js', async (orig) => ({ ...(await orig<typeof import('../treasuryLedger.js')>()), ingestTreasury: h.ingest }));
vi.mock('../platform.js', () => ({ patchTransaction: h.patch, fetchTransaction: h.fetchTx, listTransactions: h.list }));
vi.mock('../adapters/index.js', () => ({ rate: { quote: h.quote }, payout: { disburse: h.disburse, status: h.pstatus }, deposit: {} }));

let tdb: TestDb; let pool: Pool;
let Q: typeof import('../withdrawalQuotes.js');
let P: typeof import('../poller.js');

const T0 = Date.parse('2026-12-11T10:00:00Z');
const memo = (id: string) => id.toUpperCase().slice(0, 8);
/** Insert a quote locked at `lockedAt` that expires `windowMin` later (set directly so tests control the clock). */
async function quote(id: string, o: { lockedAt?: number; windowMin?: number; usdc?: string; inr?: string } = {}) {
  const lockedAt = new Date(o.lockedAt ?? T0), expiresAt = new Date(lockedAt.getTime() + (o.windowMin ?? 15) * 60_000);
  await pool.query(
    `INSERT INTO nordstern.withdrawal_quotes (transaction_id, amount_usdc, inr_per_usdc, gross_inr, fee_inr, amount_inr, rate_source, memo, locked_at, expires_at)
     VALUES ($1,$2,'92.72',$3,'0.00',$3,'test',$4,$5,$6)`, [id, o.usdc ?? '10.0000000', o.inr ?? '927.20', memo(id), lockedAt, expiresAt]);
}
const pay = (id: string, o: { at?: number; amount?: string; hash?: string; op?: string } = {}) => {
  const operationId = o.op ?? o.hash ?? `op-${id}-${o.at ?? 0}-${o.amount ?? 'x'}`;
  return { operationId, hash: `tx-${operationId}`, memo: memo(id), amount: o.amount ?? '10.0000000', paidAt: new Date(o.at ?? T0 + 60_000).toISOString(), pagingToken: operationId, source: 'GCUSTOMER' };
};
/** Place payments in the inbound ledger exactly as the Horizon walk would. */
const seed = async (...ps: Array<ReturnType<typeof pay>>) => {
  for (const p of ps) await pool.query(
    `INSERT INTO nordstern.treasury_inbound (operation_id, tx_hash, memo, amount_usdc, paid_at, paging_token, source) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [p.operationId, p.hash, p.memo, p.amount, p.paidAt, p.pagingToken, p.source]);
};
const OWNER = { id: 'op-owner', role: 'owner' };
const why = { reason: 'customer_contacted', note: 'verified on chain and spoke to the customer' };
const cls = async (id: string) => (await pool.query('SELECT classification, review_status FROM nordstern.withdrawal_receipts WHERE transaction_id=$1 ORDER BY paid_at', [id])).rows;

beforeAll(async () => {
  tdb = await startTestDb(); pool = tdb.pool;
  Q = await import('../withdrawalQuotes.js'); P = await import('../poller.js');
}, 180_000);
afterAll(async () => { await tdb?.stop(); });
beforeEach(async () => {
  await pool.query('TRUNCATE nordstern.withdrawal_payouts, nordstern.withdrawal_receipts, nordstern.withdrawal_quotes, nordstern.treasury_inbound, nordstern.withdrawal_excess, nordstern.audit_logs CASCADE');
  h.ingest.mockReset().mockResolvedValue({ stored: 0, caughtUp: true });
  h.pstatus.mockReset();
  h.disburse.mockReset().mockResolvedValue({ status: 'completed', reference: 'REF' });
  h.patch.mockReset().mockResolvedValue(undefined);
  h.fetchTx.mockReset().mockResolvedValue({ status: 'pending_anchor' });
  h.list.mockReset().mockResolvedValue([]);
  h.quote.mockReset().mockRejectedValue(new Error('rate feed must not be consulted'));
});

describe('the quote is immutable and unique', () => {
  const terms = (rate: string, inr: string) => ({ transactionId: 'tq1', amountUsdc: '10', memo: 'TQ1', inrPerUsdc: rate, grossInr: inr, feeInr: '0.00', amountInr: inr, rateSource: 's' });
  it('a second lock returns the FIRST terms and never replaces them', async () => {
    const a = await Q.lockQuote(terms('92.00', '920.00'));
    const b = await Q.lockQuote(terms('99.00', '990.00'));
    expect([a.created, b.created]).toEqual([true, false]);
    expect(b.quote.amountInr).toBe('920.00');
  });
  it('20 concurrent confirmations with DIFFERENT prices produce exactly one quote; everyone sees the same one', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => Q.lockQuote({ ...terms(`${90 + i}.00`, `${900 + i * 10}.00`), transactionId: 'tc' })));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.quote.id)).size).toBe(1);
    expect(new Set(results.map((r) => r.quote.amountInr)).size).toBe(1);
    expect((await pool.query("SELECT count(*)::int n FROM nordstern.withdrawal_quotes WHERE transaction_id='tc'")).rows[0].n).toBe(1);
  });
  it('a memo already used by a DIFFERENT withdrawal is refused (never silently reuses another customer\'s quote)', async () => {
    await Q.lockQuote({ ...terms('92.00', '920.00'), transactionId: 'ta1', memo: 'SAMEMEMO' });
    await expect(Q.lockQuote({ ...terms('92.00', '920.00'), transactionId: 'ta2', memo: 'SAMEMEMO' })).rejects.toMatchObject({ code: '23505' });
    expect(await Q.getQuote('ta2')).toBeNull();
  });
  it('the database itself refuses UPDATE and DELETE of agreed terms', async () => {
    await Q.lockQuote(terms('92.00', '920.00'));
    await expect(pool.query("UPDATE nordstern.withdrawal_quotes SET amount_inr='1.00' WHERE transaction_id='tq1'")).rejects.toThrow(/immutable/);
    await expect(pool.query("DELETE FROM nordstern.withdrawal_quotes WHERE transaction_id='tq1'")).rejects.toThrow(/immutable/);
  });
  it('expiry is set from the configured window, in the database clock', async () => {
    const { quote: q } = await Q.lockQuote({ ...terms('92.00', '920.00'), transactionId: 'tw' }, 300);
    expect(q.expiresAt.getTime() - q.lockedAt.getTime()).toBe(300_000);
  });
});

describe('classification uses the ON-CHAIN inclusion time', () => {
  beforeEach(async () => { await quote('tx1'); });
  const at = (ms: number) => T0 + ms;
  const expires = T0 + 15 * 60_000;
  it('exact amount inside the window → accepted (no review)', async () => {
    await Q.recordPayment('tx1', pay('tx1'));
    expect(await cls('tx1')).toEqual([{ classification: 'accepted', review_status: 'none' }]);
  });
  it('the deadline is INCLUSIVE: included exactly at expiry is on time; 1 ms later is late', async () => {
    await Q.recordPayment('tx1', pay('tx1', { at: expires, hash: 'on-time' }));
    expect((await cls('tx1'))[0].classification).toBe('accepted');
    await pool.query('TRUNCATE nordstern.withdrawal_receipts CASCADE');
    await Q.recordPayment('tx1', pay('tx1', { at: expires + 1, hash: 'late' }));
    expect(await cls('tx1')).toEqual([{ classification: 'late', review_status: 'open' }]);
  });
  it('a payment INCLUDED in time but only DETECTED long after the quote expired is still accepted (detection time is irrelevant)', async () => {
    // paid_at is on-chain; the row's detected_at is "now" (2026+, far past the quote's 2026-12-11 window).
    await Q.recordPayment('tx1', pay('tx1', { at: at(5 * 60_000) }));
    const r = (await pool.query('SELECT classification, detected_at > expires_at AS detected_after FROM nordstern.withdrawal_receipts r JOIN nordstern.withdrawal_quotes q ON q.id=r.quote_id')).rows[0];
    expect(r).toMatchObject({ classification: 'accepted' });
  });
  it('a payment included AFTER expiry is late even if we noticed it instantly', async () => {
    await pool.query('TRUNCATE nordstern.withdrawal_quotes CASCADE'); await quote('tx1', { lockedAt: Date.now() - 20 * 60_000 });   // expired 5 min ago, real clock
    await Q.recordPayment('tx1', pay('tx1', { at: Date.now() - 60_000 }));                                                            // included 1 min ago, detected now
    expect((await cls('tx1'))[0].classification).toBe('late');
  });
  it('included before the quote existed → before_quote (5 s clock-skew tolerance)', async () => {
    await Q.recordPayment('tx1', pay('tx1', { at: at(-4_000), hash: 'skew' }));
    expect((await cls('tx1'))[0].classification).toBe('accepted');
    await pool.query('TRUNCATE nordstern.withdrawal_receipts CASCADE');
    await Q.recordPayment('tx1', pay('tx1', { at: at(-6_000), hash: 'early' }));
    expect((await cls('tx1'))[0].classification).toBe('before_quote');
  });
  it.each([
    ['9.9999999', 'partial'], ['5', 'partial'], ['0.0000001', 'partial'], ['10.0000001', 'overpaid'], ['20', 'overpaid'], ['10', 'accepted'], ['10.0000000', 'accepted'],
  ])('amount %s → %s', async (amount, expected) => {
    await Q.recordPayment('tx1', pay('tx1', { amount }));
    expect((await cls('tx1'))[0].classification).toBe(expected);
  });
  it('late AND partial is held (late wins), never paid', async () => {
    await Q.recordPayment('tx1', pay('tx1', { at: expires + 5_000, amount: '3' }));
    expect(await Q.payableFor('tx1')).toBeNull();
  });
  it('funds received for a withdrawal that was never rate-locked → no_quote, open review', async () => {
    await Q.recordPayment('legacy', { ...pay('legacy', { op: 'hl', at: T0 }), memo: 'LEGACY' });
    expect(await cls('legacy')).toEqual([{ classification: 'no_quote', review_status: 'open' }]);
    expect(await Q.payableFor('legacy')).toBeNull();
  });
});

describe('duplicate callbacks and duplicate payments', () => {
  beforeEach(async () => { await quote('td'); });
  it('the SAME payment recorded repeatedly (duplicate webhook / re-scan) is one row with a stable outcome', async () => {
    const p = pay('td');
    const rs = await Promise.all(Array.from({ length: 10 }, () => Q.recordPayment('td', p)));
    expect(new Set(rs.map((r) => r.classification))).toEqual(new Set(['accepted']));
    expect(await cls('td')).toHaveLength(1);
  });
  it('a SECOND exact payment (different tx) is a duplicate for review; only one is ever accepted', async () => {
    await Q.recordPayment('td', pay('td', { hash: 'a', at: T0 + 1000 }));
    await Q.recordPayment('td', pay('td', { hash: 'b', at: T0 + 2000 }));
    expect(await cls('td')).toEqual([{ classification: 'accepted', review_status: 'none' }, { classification: 'duplicate', review_status: 'none' }]);   // a duplicate has no PAYOUT decision; its funds go to the excess ledger
  });
  it('two DIFFERENT qualifying payments recorded concurrently → exactly one accepted', async () => {
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((x, i) => Q.recordPayment('td', pay('td', { hash: x, at: T0 + 1000 + i }))));
    const rows = await cls('td');
    expect(rows.filter((r) => r.classification === 'accepted')).toHaveLength(1);
    expect(rows.filter((r) => r.classification === 'duplicate')).toHaveLength(4);
  });
  it('the database refuses a second accepted receipt even if application logic were bypassed', async () => {
    await Q.recordPayment('td', pay('td', { hash: 'a' }));
    await expect(pool.query(
      `INSERT INTO nordstern.withdrawal_receipts (operation_id, stellar_tx_hash, transaction_id, amount_usdc, paid_at, classification) VALUES ('zz','zz','td','10',now(),'accepted')`)).rejects.toThrow(/withdrawal_one_accepted/);
  });
  it('reconcileInbound is idempotent across repeated runs', async () => {
    await seed(pay('td'));
    await Q.reconcileInbound(); await Q.reconcileInbound();
    expect(await cls('td')).toHaveLength(1);
  });
});

describe('payout: locked amount, never repriced', () => {
  const wtx = (id: string, status = 'pending_anchor') => ({ id, kind: 'withdrawal', status, destination_account: 'bank-' + id });
  it('an accepted payment is paid at the LOCKED INR, with the feed and the oracle completely unavailable', async () => {
    await quote('tp1'); await seed(pay('tp1'));
    await P.processWithdrawal(wtx('tp1'));
    expect(h.disburse).toHaveBeenCalledTimes(1);
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '927.20', usdcAmount: '10.0000000' });
    expect(h.quote).not.toHaveBeenCalled();
  });
  it('the AP advanced the tx but we had not seen the payment: it is verified on chain first', async () => {
    await quote('tp2'); await seed(pay('tp2'));
    expect(await Q.receiptsFor('tp2')).toHaveLength(0);
    await P.processWithdrawal(wtx('tp2'));
    expect(h.ingest).toHaveBeenCalled(); expect(h.disburse).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['partial', { amount: '4' }], ['over-paid', { amount: '11' }], ['late', { at: T0 + 16 * 60_000 }], ['before the quote', { at: T0 - 60_000 }],
  ])('%s payment: NOT paid, held for review', async (_n, o) => {
    await quote('th'); await seed(pay('th', o));
    await P.processWithdrawal(wtx('th')); await P.processWithdrawal(wtx('th'));
    expect(h.disburse).not.toHaveBeenCalled();
    expect((await Q.listOpenReviews()).map((r) => r.transactionId)).toEqual(['th']);
  });
  it('AP says funds arrived but nothing verifiable is on chain: held, nothing paid', async () => {
    await quote('tn'); await P.processWithdrawal(wtx('tn'));
    expect(h.disburse).not.toHaveBeenCalled();
  });
  it('funds received with NO locked rate (in-flight at deploy): flagged for review, never repriced', async () => {
    await seed({ ...pay('lg', { op: 'leg', at: T0 }) });
    await P.processWithdrawal(wtx('lg'));
    expect(h.disburse).not.toHaveBeenCalled(); expect(h.quote).not.toHaveBeenCalled();
    expect((await Q.listOpenReviews())[0]).toMatchObject({ transactionId: 'lg', classification: 'no_quote' });
  });
  it('a previously agreed payout amount is PRESERVED (legacy/retry), whatever the quote says', async () => {
    await quote('tl', { inr: '927.20' });
    await pool.query(`INSERT INTO nordstern.withdrawal_payouts (transaction_id, amount_usdc, amount_inr, status) VALUES ('tl','10.00','850.00','failed')`);
    await P.processWithdrawal(wtx('tl'));
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '850.00', usdcAmount: '10.00' });
    expect(h.ingest).not.toHaveBeenCalled();
  });
  it('a DEFINITIVE provider failure is retried with the exact same amount and idempotency key', async () => {
    await quote('tr'); await seed(pay('tr'));
    h.disburse.mockResolvedValueOnce({ status: 'failed', message: 'beneficiary rejected' }).mockResolvedValue({ status: 'completed', reference: 'R' });
    await P.processWithdrawal(wtx('tr')); await P.processWithdrawal(wtx('tr')); await P.processWithdrawal(wtx('tr'));   // third: already paid
    expect(h.disburse).toHaveBeenCalledTimes(2);
    expect(new Set(h.disburse.mock.calls.map((c) => c[0].inrAmount))).toEqual(new Set(['927.20']));
    expect(new Set(h.disburse.mock.calls.map((c) => c[0].idempotencyKey))).toEqual(new Set(['tr']));
  });
  it('concurrent payout attempts pay once', async () => {
    await quote('tcc'); await seed(pay('tcc'));
    await Promise.all(Array.from({ length: 8 }, () => P.processWithdrawal(wtx('tcc'))));
    expect(h.disburse).toHaveBeenCalledTimes(1);
  });
});

describe('operator review: authorised, reasoned, audited', () => {
  const wtx = (id: string) => ({ id, kind: 'withdrawal', status: 'expired', destination_account: 'bank-' + id });
  const dec = (o: Record<string, unknown> = {}) => ({ action: 'approve' as const, ...why, actor: OWNER, ...o });
  async function late(id: string, amount = '10.0000000') { await quote(id); const p = pay(id, { at: T0 + 20 * 60_000, op: 'L-' + id, amount }); await Q.recordPayment(id, p); return p.operationId; }
  const audit = async () => (await pool.query('SELECT action, detail, actor FROM nordstern.audit_logs ORDER BY seq')).rows;

  it('approving a LATE exact payment pays the LOCKED amount, even though the AP session expired; the decision is audited', async () => {
    const op = await late('ta');
    await Q.resolveReview(op, dec());
    h.fetchTx.mockResolvedValue(wtx('ta')); await P.payHeldReceipts();
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '927.20', usdcAmount: '10.0000000' });
    expect(h.patch).not.toHaveBeenCalled();
    expect(await Q.listOpenReviews()).toHaveLength(0);
    const [a] = await audit();
    expect(a).toMatchObject({ action: 'withdrawal.review.approve', actor: 'op-owner' });
    expect(a.detail).toMatch(/op=L-ta .*inr=927\.20 reason=customer_contacted note=.*role=owner/);
  });
  it.each([['member'], ['billing'], ['none'], ['']])('role %j can NOT decide (and nothing changes)', async (role) => {
    const op = await late('tf');
    await expect(Q.resolveReview(op, dec({ actor: { id: 'x', role } }))).rejects.toMatchObject({ code: 'forbidden' });
    expect((await Q.listOpenReviews())).toHaveLength(1); expect(await audit()).toHaveLength(0);
  });
  it('an admin may decide', async () => {
    const op = await late('tg'); await Q.resolveReview(op, dec({ actor: { id: 'a', role: 'admin' } }));
    expect((await Q.listOpenReviews())).toHaveLength(0);
  });
  it.each([
    ['no reason', { reason: undefined }], ['unknown reason', { reason: 'because' }], ['no note', { note: undefined }], ['blank note', { note: '   ' }], ['short note', { note: 'ok' }],
  ])('%s → rejected, nothing recorded', async (_n, o) => {
    const op = await late('tn2');
    await expect(Q.resolveReview(op, dec(o))).rejects.toMatchObject({ code: 'invalid' });
    expect(await Q.listOpenReviews()).toHaveLength(1); expect(await audit()).toHaveLength(0);
  });
  it('two held payments for one withdrawal cannot both be approved; the refused decision leaves NO audit record', async () => {
    await quote('tm');
    await Q.recordPayment('tm', pay('tm', { op: 'L1', at: T0 + 20 * 60_000 })); await Q.recordPayment('tm', pay('tm', { op: 'L2', at: T0 + 21 * 60_000 }));
    await Q.resolveReview('L1', dec());
    await expect(Q.resolveReview('L2', dec())).rejects.toMatchObject({ code: 'conflict' });
    expect(await audit()).toHaveLength(1);
  });
  it('a payment with no agreed rate (partial / no quote) needs an EXPLICIT operator amount', async () => {
    await quote('tb'); await Q.recordPayment('tb', pay('tb', { amount: '4', op: 'P' }));
    await expect(Q.resolveReview('P', dec())).rejects.toMatchObject({ code: 'invalid' });
    await Q.resolveReview('P', dec({ inrAmount: '370.88' }));
    h.fetchTx.mockResolvedValue(wtx('tb')); await P.payHeldReceipts();
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '370.88', usdcAmount: '4' });
  });
  it('a LATE payment that does not cover the quote cannot be approved at the locked rate', async () => {
    const op = await late('tx9', '4.0000000');
    await expect(Q.resolveReview(op, dec())).rejects.toMatchObject({ code: 'invalid' });
  });
  it.each(['0', '-5', '1e3', 'abc', '10.123', ''])('rejects an invalid operator amount %j', async (inr) => {
    await quote('tv'); await Q.recordPayment('tv', pay('tv', { amount: '4', op: 'V' }));
    await expect(Q.resolveReview('V', dec({ inrAmount: inr }))).rejects.toMatchObject({ code: 'invalid' });
  });
  it('reject → never paid; a resolved review cannot be resolved again; unknown → not_found', async () => {
    const op = await late('tj'); await Q.resolveReview(op, dec({ action: 'reject' }));
    h.fetchTx.mockResolvedValue(wtx('tj')); await P.payHeldReceipts();
    expect(h.disburse).not.toHaveBeenCalled();
    await expect(Q.resolveReview(op, dec())).rejects.toMatchObject({ code: 'not_open' });
    await expect(Q.resolveReview('nope', dec({ action: 'reject' }))).rejects.toMatchObject({ code: 'not_found' });
  });
  it('an on-time payment noticed only after the AP session expired is still paid (from our records)', async () => {
    await quote('te'); await Q.recordPayment('te', pay('te'));
    h.fetchTx.mockResolvedValue(wtx('te')); await P.payHeldReceipts();
    expect(h.disburse).toHaveBeenCalledTimes(1);
  });
});

describe('excess funds and duplicates are SEPARATE from the agreed payout', () => {
  const wtx = (id: string) => ({ id, kind: 'withdrawal', status: 'pending_anchor', destination_account: 'bank-' + id });
  const excess = async () => (await pool.query('SELECT kind, excess_usdc, status, operation_id FROM nordstern.withdrawal_excess ORDER BY id')).rows;
  const dec = (o: Record<string, unknown> = {}) => ({ action: 'approve' as const, ...why, actor: OWNER, ...o });

  it('an OVERPAYMENT: only the quoted USDC is paid out; the surplus is its own open record', async () => {
    await quote('xo'); const p = pay('xo', { amount: '12.5000000', op: 'over' }); await Q.recordPayment('xo', p);
    expect(await excess()).toEqual([{ kind: 'overpaid', excess_usdc: '2.5000000', status: 'open', operation_id: 'over' }]);
    await Q.resolveReview('over', dec());                                     // pays the LOCKED amount (the payment covers the quote)
    await P.processWithdrawal(wtx('xo'));
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '927.20', usdcAmount: '10.0000000' });   // NOT 12.5
  });
  it('a DUPLICATE is never payable: no payout review, only an excess record; approving it is refused', async () => {
    await quote('xd'); await Q.recordPayment('xd', pay('xd', { op: 'first', at: T0 + 1000 }));
    await Q.recordPayment('xd', pay('xd', { op: 'second', at: T0 + 2000 }));
    expect(await excess()).toEqual([{ kind: 'duplicate', excess_usdc: '10.0000000', status: 'open', operation_id: 'second' }]);
    expect(await Q.listOpenReviews()).toHaveLength(0);
    await expect(Q.resolveReview('second', dec())).rejects.toMatchObject({ code: 'invalid' });
    await P.processWithdrawal(wtx('xd'));
    expect(h.disburse).toHaveBeenCalledTimes(1);                              // the first payment pays once; the duplicate never does
  });
  it('excess disposition: needs authority, reason, note, and (for a refund) the on-chain refund hash; it is audited', async () => {
    await quote('xe'); await Q.recordPayment('xe', pay('xe', { amount: '12', op: 'ov' }));
    const id = (await Q.listOpenExcess())[0]!.id;
    await expect(Q.resolveExcess(id, { disposition: 'refunded', ...why, actor: { id: 'm', role: 'member' }, refundTxHash: 'a'.repeat(64) })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(Q.resolveExcess(id, { disposition: 'refunded', ...why, actor: OWNER })).rejects.toMatchObject({ code: 'invalid' });            // no hash
    await expect(Q.resolveExcess(id, { disposition: 'refunded', reason: 'other', note: 'x', actor: OWNER, refundTxHash: 'a'.repeat(64) })).rejects.toMatchObject({ code: 'invalid' });   // short note
    await Q.resolveExcess(id, { disposition: 'refunded', ...why, actor: OWNER, refundTxHash: 'a'.repeat(64) });
    expect((await excess())[0]!.status).toBe('refunded');
    await expect(Q.resolveExcess(id, { disposition: 'retained', ...why, actor: OWNER })).rejects.toMatchObject({ code: 'not_open' });
    expect((await pool.query("SELECT action FROM nordstern.audit_logs")).rows.map((r) => r.action)).toEqual(['withdrawal.excess.refunded']);
  });
  it('an exact payment creates no excess', async () => {
    await quote('xn'); await Q.recordPayment('xn', pay('xn')); expect(await excess()).toEqual([]);
  });
});

describe('payment identity is the OPERATION, not the transaction', () => {
  it('one transaction carrying TWO payments to the treasury yields two receipts, each judged on its own', async () => {
    await quote('mo');
    await seed(pay('mo', { op: 'op-1', amount: '10.0000000', at: T0 + 1000 }), { ...pay('mo', { op: 'op-2', amount: '10.0000000', at: T0 + 1000 }), hash: 'tx-op-1' });   // same tx hash
    await Q.reconcileInbound();
    expect(await cls('mo')).toEqual([{ classification: 'accepted', review_status: 'none' }, { classification: 'duplicate', review_status: 'none' }]);
    expect((await pool.query("SELECT DISTINCT stellar_tx_hash FROM nordstern.withdrawal_receipts")).rows).toHaveLength(1);
  });
  it('two partial operations in one transaction are two partials (never silently summed)', async () => {
    await quote('mp');
    await seed(pay('mp', { op: 'a', amount: '5', at: T0 + 1000 }), { ...pay('mp', { op: 'b', amount: '5', at: T0 + 1000 }), hash: 'tx-a' });
    await Q.reconcileInbound();
    expect((await cls('mp')).map((r) => r.classification)).toEqual(['partial', 'partial']);
  });
});

describe('late payments are discoverable regardless of age', () => {
  it('a payment that arrives days after the quote and the AP session are long gone is still matched, flagged late, and reviewable', async () => {
    const lockedAt = T0 - 5 * 86_400_000;
    await quote('lt', { lockedAt });                                            // quote from 5 days ago (window long over)
    await seed(pay('lt', { at: Date.now() - 60_000, op: 'very-late' }));        // ingested just now, nothing watches this withdrawal any more
    const fresh = await Q.reconcileInbound();                                   // note: no AP involvement at all
    expect(fresh.get('lt')![0]).toMatchObject({ classification: 'late', reviewStatus: 'open' });
    expect((await Q.listOpenReviews())[0]).toMatchObject({ transactionId: 'lt', classification: 'late' });
  });
  it('the 24 h monitoring window no longer exists: a quote 40 days old still reconciles', async () => {
    await quote('lt2', { lockedAt: T0 - 40 * 86_400_000 });
    await seed(pay('lt2', { at: T0 - 40 * 86_400_000 + 60_000, op: 'old-ok' }));
    expect((await Q.reconcileInbound()).get('lt2')![0].classification).toBe('accepted');
  });
  it('inbound payments nobody claims stay visible to operators instead of vanishing', async () => {
    await seed({ ...pay('zz', { op: 'stray' }), memo: 'NOBODY' }, { ...pay('zz', { op: 'nomemo' }), memo: null as unknown as string });
    await Q.reconcileInbound();
    const { listUnmatchedInbound } = await import('../treasuryLedger.js');
    expect((await listUnmatchedInbound()).map((r) => r.operationId).sort()).toEqual(['nomemo', 'stray']);
  });
});

describe('payout idempotency: a timeout or lost response can NEVER cause a second fiat payout', () => {
  const wtx = (id: string) => ({ id, kind: 'withdrawal', status: 'pending_anchor', destination_account: 'bank-' + id });
  const row = async (id: string) => (await pool.query('SELECT status, reference FROM nordstern.withdrawal_payouts WHERE transaction_id=$1', [id])).rows[0];
  beforeEach(async () => { await quote('pi'); await seed(pay('pi')); });

  it('the response is LOST after the PSP paid: marked unknown, NOT re-sent on any later tick, then settled from the PSP\'s own record', async () => {
    h.disburse.mockRejectedValueOnce(new PayoutOutcomeUnknownError('socket hang up'));
    await P.processWithdrawal(wtx('pi')).catch(() => {});
    expect((await row('pi')).status).toBe('unknown');
    for (let i = 0; i < 5; i++) await P.processWithdrawal(wtx('pi'));              // five more ticks: must not send again
    expect(h.disburse).toHaveBeenCalledTimes(1);
    h.pstatus.mockResolvedValue({ status: 'completed', reference: 'CF123' });      // the PSP DID pay
    await P.resolveInFlightPayouts();
    expect(await row('pi')).toMatchObject({ status: 'completed', reference: 'CF123' });
    await P.processWithdrawal(wtx('pi'));
    expect(h.disburse).toHaveBeenCalledTimes(1);                                   // paid exactly once
  });
  it('ANY unclassified error (a bare Error, a TypeError) is treated as unknown, never as a safe failure', async () => {
    h.disburse.mockRejectedValueOnce(new TypeError('cannot read properties of undefined'));
    await P.processWithdrawal(wtx('pi')).catch(() => {});
    expect((await row('pi')).status).toBe('unknown');
    await P.processWithdrawal(wtx('pi')); expect(h.disburse).toHaveBeenCalledTimes(1);
  });
  it('the PSP never saw the request (not_found): released for a retry with the SAME key and amount', async () => {
    h.disburse.mockRejectedValueOnce(new PayoutOutcomeUnknownError('timeout')).mockResolvedValue({ status: 'completed', reference: 'R2' });
    await P.processWithdrawal(wtx('pi')).catch(() => {});
    h.pstatus.mockResolvedValue({ status: 'not_found' });
    await P.resolveInFlightPayouts();
    expect((await row('pi')).status).toBe('failed');
    await P.processWithdrawal(wtx('pi'));
    expect(h.disburse).toHaveBeenCalledTimes(2);
    expect(h.disburse.mock.calls[1]![0]).toMatchObject({ idempotencyKey: 'pi', inrAmount: '927.20' });
    expect((await row('pi')).status).toBe('completed');
  });
  it('the PSP reports failure: released for retry; reports pending: left alone and polled again', async () => {
    h.disburse.mockRejectedValueOnce(new PayoutOutcomeUnknownError('timeout'));
    await P.processWithdrawal(wtx('pi')).catch(() => {});
    h.pstatus.mockResolvedValueOnce({ status: 'pending', reference: 'CFP' });
    await P.resolveInFlightPayouts();
    expect(await row('pi')).toMatchObject({ status: 'pending', reference: 'CFP' });
    await P.processWithdrawal(wtx('pi')); expect(h.disburse).toHaveBeenCalledTimes(1);
    h.pstatus.mockResolvedValueOnce({ status: 'failed', message: 'beneficiary bank down' });
    await P.resolveInFlightPayouts();
    expect((await row('pi')).status).toBe('failed');
  });
  it('if the status lookup itself fails, the payout stays unresolved (still never re-sent)', async () => {
    h.disburse.mockRejectedValueOnce(new PayoutOutcomeUnknownError('timeout'));
    await P.processWithdrawal(wtx('pi')).catch(() => {});
    h.pstatus.mockRejectedValue(new Error('cashfree 503'));
    await P.resolveInFlightPayouts(); await P.processWithdrawal(wtx('pi'));
    expect((await row('pi')).status).toBe('unknown'); expect(h.disburse).toHaveBeenCalledTimes(1);
  });
  it('a provider that accepts the transfer as PENDING is not re-sent either (it used to be marked failed and re-driven every tick)', async () => {
    h.disburse.mockResolvedValue({ status: 'pending', reference: 'CF9' });
    for (let i = 0; i < 4; i++) await P.processWithdrawal(wtx('pi'));
    expect(h.disburse).toHaveBeenCalledTimes(1); expect((await row('pi')).status).toBe('pending');
  });
  it('a crash mid-payout (row stuck in processing) is resolved via the PSP, never blindly re-sent', async () => {
    await pool.query(`INSERT INTO nordstern.withdrawal_payouts (transaction_id, amount_usdc, amount_inr, status, updated_at) VALUES ('pc','10','927.20','processing', now() - interval '10 minutes')`);
    h.pstatus.mockResolvedValue({ status: 'completed', reference: 'CRASH' });
    await P.resolveInFlightPayouts();
    expect(await row('pc')).toMatchObject({ status: 'completed', reference: 'CRASH' }); expect(h.disburse).not.toHaveBeenCalled();
  });
  it('NotSent (e.g. missing credentials) is the only exception class that is safely retried immediately', async () => {
    h.disburse.mockRejectedValueOnce(new PayoutNotSentError('not configured')).mockResolvedValue({ status: 'completed', reference: 'OK' });
    await P.processWithdrawal(wtx('pi')).catch(() => {});
    expect((await row('pi')).status).toBe('failed');
    await P.processWithdrawal(wtx('pi'));
    expect(h.disburse).toHaveBeenCalledTimes(2); expect((await row('pi')).status).toBe('completed');
  });
});

describe('detection and the session reaper (poller)', () => {
  const ap = (id: string, status: string, startedMinAgo = 1) => ({ id, kind: 'withdrawal', status, started_at: new Date(Date.now() - startedMinAgo * 60_000).toISOString() });
  const nowMs = () => Date.now();

  it('only an exact, on-time payment advances the AP transaction; partial/late/over are flagged but not advanced', async () => {
    for (const id of ['ok1', 'pa1', 'ov1']) await quote(id, { lockedAt: nowMs() - 60_000 });
    h.list.mockResolvedValue([ap('ok1', 'pending_user_transfer_start'), ap('pa1', 'pending_user_transfer_start'), ap('ov1', 'pending_user_transfer_start')]);
    const t = nowMs();
    await seed(pay('ok1', { at: t - 30_000 }), pay('pa1', { at: t - 30_000, amount: '3' }), pay('ov1', { at: t - 30_000, amount: '12' }));
    await P.detectIncomingWithdrawals();
    const patched = h.patch.mock.calls.filter((c) => c[1].status === 'pending_anchor').map((c) => c[0]);
    expect(patched).toEqual(['ok1']);
    expect((await Q.listOpenReviews()).map((r) => r.classification).sort()).toEqual(['overpaid', 'partial']);
  });
  it('an EXPIRED AP session with a quote is still scanned, so a late payment is flagged rather than lost', async () => {
    await quote('ex1', { lockedAt: nowMs() - 40 * 60_000 });
    h.list.mockResolvedValue([ap('ex1', 'expired', 40)]);
    await seed(pay('ex1', { at: nowMs() - 5 * 60_000 }));
    await P.detectIncomingWithdrawals();
    expect((await Q.listOpenReviews())[0]).toMatchObject({ transactionId: 'ex1', classification: 'late' });
    expect(h.patch).not.toHaveBeenCalled();
  });
  it('a quoted withdrawal lives for its quote window (not the generic 5 minutes) and is expired afterwards', async () => {
    await quote('rp1', { lockedAt: nowMs() - 8 * 60_000 });                    // locked 8 min ago, window 15 → alive
    await quote('rp2', { lockedAt: nowMs() - 20 * 60_000 });                   // expired 5 min ago
    h.list.mockResolvedValue([ap('rp1', 'pending_user_transfer_start', 8), ap('rp2', 'pending_user_transfer_start', 20)]);
    await P.reapStaleSessions();
    expect(h.patch.mock.calls.map((c) => c[0])).toEqual(['rp2']);
    expect(h.patch.mock.calls[0]![1].status).toBe('expired');
  });
  it('a withdrawal with ANY payment on record is never reaped out from under a review', async () => {
    await quote('rp3', { lockedAt: nowMs() - 30 * 60_000 }); await Q.recordPayment('rp3', pay('rp3', { at: nowMs() - 5 * 60_000 }));
    h.list.mockResolvedValue([ap('rp3', 'pending_user_transfer_start', 30)]);
    await P.reapStaleSessions();
    expect(h.patch).not.toHaveBeenCalled();
  });
  it('an unconfirmed (no quote) session still expires after 5 minutes, as before', async () => {
    h.list.mockResolvedValue([ap('nq1', 'incomplete', 6), ap('nq2', 'incomplete', 2)]);
    await P.reapStaleSessions();
    expect(h.patch.mock.calls.map((c) => c[0])).toEqual(['nq1']);
  });
});
