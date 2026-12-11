import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from './_harness.js';

// ─── Withdrawal rate lock (R4): financial edge cases on REAL Postgres ───────────────
// Real withdrawalQuotes.ts + poller.ts + migrations. Stubbed: the chain scan (stellar.js), the Anchor Platform, the PSP.

const h = vi.hoisted(() => ({ findPayments: vi.fn(), disburse: vi.fn(), patch: vi.fn(), fetchTx: vi.fn(), list: vi.fn(), quote: vi.fn() }));
vi.mock('../stellar.js', () => ({
  generateMemo: (id: string) => id.replace(/-/g, '').slice(0, 8).toUpperCase(),
  findTreasuryPaymentsByMemo: h.findPayments,
}));
vi.mock('../platform.js', () => ({ patchTransaction: h.patch, fetchTransaction: h.fetchTx, listTransactions: h.list }));
vi.mock('../adapters/index.js', () => ({ rate: { quote: h.quote }, payout: { disburse: h.disburse }, deposit: {} }));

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
const pay = (id: string, o: { at?: number; amount?: string; hash?: string } = {}) =>
  ({ hash: o.hash ?? `h-${id}-${o.at ?? 0}-${o.amount ?? 'x'}`, memo: memo(id), amount: o.amount ?? '10.0000000', paidAt: new Date(o.at ?? T0 + 60_000).toISOString() });
const cls = async (id: string) => (await pool.query('SELECT classification, review_status FROM nordstern.withdrawal_receipts WHERE transaction_id=$1 ORDER BY paid_at', [id])).rows;

beforeAll(async () => {
  tdb = await startTestDb(); pool = tdb.pool;
  Q = await import('../withdrawalQuotes.js'); P = await import('../poller.js');
}, 180_000);
afterAll(async () => { await tdb?.stop(); });
beforeEach(async () => {
  await pool.query('TRUNCATE nordstern.withdrawal_payouts, nordstern.withdrawal_receipts, nordstern.withdrawal_quotes CASCADE');
  h.findPayments.mockReset().mockResolvedValue([]);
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
    await pool.query('TRUNCATE nordstern.withdrawal_receipts');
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
    await pool.query('TRUNCATE nordstern.withdrawal_receipts');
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
    await Q.recordPayment('legacy', { hash: 'hl', memo: 'LEGACY', amount: '10.0000000', paidAt: new Date(T0).toISOString() });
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
    expect(await cls('td')).toEqual([{ classification: 'accepted', review_status: 'none' }, { classification: 'duplicate', review_status: 'open' }]);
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
      `INSERT INTO nordstern.withdrawal_receipts (stellar_tx_hash, transaction_id, amount_usdc, paid_at, classification) VALUES ('zz','td','10',now(),'accepted')`)).rejects.toThrow(/withdrawal_one_accepted/);
  });
  it('settleWithdrawals is idempotent across repeated scans', async () => {
    h.findPayments.mockResolvedValue([pay('td')]);
    await Q.settleWithdrawals([{ id: 'td', memo: memo('td') }]); await Q.settleWithdrawals([{ id: 'td', memo: memo('td') }]);
    expect(await cls('td')).toHaveLength(1);
  });
});

describe('payout: locked amount, never repriced', () => {
  const wtx = (id: string, status = 'pending_anchor') => ({ id, kind: 'withdrawal', status, destination_account: 'bank-' + id });
  it('an accepted payment is paid at the LOCKED INR, with the feed and the oracle completely unavailable', async () => {
    await quote('tp1'); h.findPayments.mockResolvedValue([pay('tp1')]);
    await P.processWithdrawal(wtx('tp1'));
    expect(h.disburse).toHaveBeenCalledTimes(1);
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '927.20', usdcAmount: '10.0000000' });
    expect(h.quote).not.toHaveBeenCalled();
  });
  it('the AP advanced the tx but we had not seen the payment: it is verified on chain first', async () => {
    await quote('tp2'); h.findPayments.mockResolvedValue([pay('tp2')]);
    expect(await Q.receiptsFor('tp2')).toHaveLength(0);
    await P.processWithdrawal(wtx('tp2'));
    expect(h.findPayments).toHaveBeenCalled(); expect(h.disburse).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['partial', { amount: '4' }], ['over-paid', { amount: '11' }], ['late', { at: T0 + 16 * 60_000 }], ['before the quote', { at: T0 - 60_000 }],
  ])('%s payment: NOT paid, held for review', async (_n, o) => {
    await quote('th'); h.findPayments.mockResolvedValue([pay('th', o)]);
    await P.processWithdrawal(wtx('th')); await P.processWithdrawal(wtx('th'));
    expect(h.disburse).not.toHaveBeenCalled();
    expect((await Q.listOpenReviews()).map((r) => r.transactionId)).toEqual(['th']);
  });
  it('AP says funds arrived but nothing verifiable is on chain: held, nothing paid', async () => {
    await quote('tn'); await P.processWithdrawal(wtx('tn'));
    expect(h.disburse).not.toHaveBeenCalled();
  });
  it('funds received with NO locked rate (in-flight at deploy): flagged for review, never repriced', async () => {
    h.findPayments.mockResolvedValue([{ hash: 'leg', memo: memo('lg'), amount: '10.0000000', paidAt: new Date(T0).toISOString() }]);
    await P.processWithdrawal(wtx('lg'));
    expect(h.disburse).not.toHaveBeenCalled(); expect(h.quote).not.toHaveBeenCalled();
    expect((await Q.listOpenReviews())[0]).toMatchObject({ transactionId: 'lg', classification: 'no_quote' });
  });
  it('a previously agreed payout amount is PRESERVED (legacy/retry), whatever the quote says', async () => {
    await quote('tl', { inr: '927.20' });
    await pool.query(`INSERT INTO nordstern.withdrawal_payouts (transaction_id, amount_usdc, amount_inr, status) VALUES ('tl','10.00','850.00','failed')`);
    await P.processWithdrawal(wtx('tl'));
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '850.00', usdcAmount: '10.00' });
    expect(h.findPayments).not.toHaveBeenCalled();
  });
  it('retries after PSP failures pay the exact same amount every time (and money moves once)', async () => {
    await quote('tr'); h.findPayments.mockResolvedValue([pay('tr')]);
    h.disburse.mockResolvedValueOnce({ status: 'failed' }).mockRejectedValueOnce(new Error('psp 502')).mockResolvedValue({ status: 'completed', reference: 'R' });
    await P.processWithdrawal(wtx('tr'));
    await P.processWithdrawal(wtx('tr')).catch(() => {});
    await P.processWithdrawal(wtx('tr'));
    await P.processWithdrawal(wtx('tr'));       // already completed: no further payout
    expect(h.disburse).toHaveBeenCalledTimes(3);
    expect(new Set(h.disburse.mock.calls.map((c) => c[0].inrAmount))).toEqual(new Set(['927.20']));
  });
  it('concurrent payout attempts pay once', async () => {
    await quote('tcc'); h.findPayments.mockResolvedValue([pay('tcc')]);
    await Promise.all(Array.from({ length: 8 }, () => P.processWithdrawal(wtx('tcc'))));
    expect(h.disburse).toHaveBeenCalledTimes(1);
  });
});

describe('operator review', () => {
  const wtx = (id: string) => ({ id, kind: 'withdrawal', status: 'expired', destination_account: 'bank-' + id });
  async function late(id: string) { await quote(id); await Q.recordPayment(id, pay(id, { at: T0 + 20 * 60_000, hash: 'L-' + id })); return 'L-' + id; }

  it('approving a LATE payment pays the LOCKED amount (no repricing), even though the AP session expired', async () => {
    const hash = await late('ta');
    await Q.resolveReview(hash, { action: 'approve', by: 'op1', note: 'customer contacted' });
    h.fetchTx.mockResolvedValue(wtx('ta')); await P.payHeldReceipts();
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '927.20' });
    expect(h.patch).not.toHaveBeenCalled();                         // an expired AP tx is not patched
    expect((await Q.listOpenReviews())).toHaveLength(0);
  });
  it('a payment with no agreed rate (partial / no quote) needs an EXPLICIT operator amount', async () => {
    await quote('tb'); await Q.recordPayment('tb', pay('tb', { amount: '4', hash: 'P' }));
    await expect(Q.resolveReview('P', { action: 'approve', by: 'op' })).rejects.toMatchObject({ code: 'invalid' });
    await Q.resolveReview('P', { action: 'approve', by: 'op', inrAmount: '370.88' });
    h.fetchTx.mockResolvedValue(wtx('tb')); await P.payHeldReceipts();
    expect(h.disburse.mock.calls[0]![0]).toMatchObject({ inrAmount: '370.88', usdcAmount: '4' });
  });
  it.each(['0', '-5', '1e3', 'abc', '10.123', ''])('rejects an invalid operator amount %j', async (inr) => {
    await quote('tv'); await Q.recordPayment('tv', pay('tv', { amount: '4', hash: 'V' }));
    await expect(Q.resolveReview('V', { action: 'approve', by: 'op', inrAmount: inr })).rejects.toMatchObject({ code: 'invalid' });
  });
  it('reject → never paid', async () => {
    const hash = await late('tj'); await Q.resolveReview(hash, { action: 'reject', by: 'op' });
    h.fetchTx.mockResolvedValue(wtx('tj')); await P.payHeldReceipts();
    expect(h.disburse).not.toHaveBeenCalled();
  });
  it('a resolved review cannot be resolved again', async () => {
    const hash = await late('tk'); await Q.resolveReview(hash, { action: 'reject', by: 'op' });
    await expect(Q.resolveReview(hash, { action: 'approve', by: 'op' })).rejects.toMatchObject({ code: 'not_open' });
    await expect(Q.resolveReview('nope', { action: 'reject', by: 'op' })).rejects.toMatchObject({ code: 'not_found' });
  });
  it('two payments of one withdrawal cannot both be approved (one payout per withdrawal)', async () => {
    await quote('tm'); await Q.recordPayment('tm', pay('tm', { hash: 'ok', at: T0 + 1000 }));      // accepted
    await Q.recordPayment('tm', pay('tm', { hash: 'dupe', at: T0 + 2000 }));                       // duplicate → review
    await expect(Q.resolveReview('dupe', { action: 'approve', by: 'op', inrAmount: '927.20' })).rejects.toMatchObject({ code: 'conflict' });
  });
  it('an on-time payment noticed only after the AP session expired is still paid (from our records)', async () => {
    await quote('te'); await Q.recordPayment('te', pay('te'));
    h.fetchTx.mockResolvedValue(wtx('te')); await P.payHeldReceipts();
    expect(h.disburse).toHaveBeenCalledTimes(1);
  });
});

describe('detection and the session reaper (poller)', () => {
  const ap = (id: string, status: string, startedMinAgo = 1) => ({ id, kind: 'withdrawal', status, started_at: new Date(Date.now() - startedMinAgo * 60_000).toISOString() });
  const nowMs = () => Date.now();

  it('only an exact, on-time payment advances the AP transaction; partial/late/over are flagged but not advanced', async () => {
    for (const id of ['ok1', 'pa1', 'ov1']) await quote(id, { lockedAt: nowMs() - 60_000 });
    h.list.mockResolvedValue([ap('ok1', 'pending_user_transfer_start'), ap('pa1', 'pending_user_transfer_start'), ap('ov1', 'pending_user_transfer_start')]);
    const t = nowMs();
    h.findPayments.mockResolvedValue([pay('ok1', { at: t - 30_000 }), pay('pa1', { at: t - 30_000, amount: '3' }), pay('ov1', { at: t - 30_000, amount: '12' })]);
    await P.detectIncomingWithdrawals();
    const patched = h.patch.mock.calls.filter((c) => c[1].status === 'pending_anchor').map((c) => c[0]);
    expect(patched).toEqual(['ok1']);
    expect((await Q.listOpenReviews()).map((r) => r.classification).sort()).toEqual(['overpaid', 'partial']);
  });
  it('an EXPIRED AP session with a quote is still scanned, so a late payment is flagged rather than lost', async () => {
    await quote('ex1', { lockedAt: nowMs() - 40 * 60_000 });
    h.list.mockResolvedValue([ap('ex1', 'expired', 40)]);
    h.findPayments.mockResolvedValue([pay('ex1', { at: nowMs() - 5 * 60_000 })]);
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
