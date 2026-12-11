import BigNumber from 'bignumber.js';
import { pool } from './db.js';
import { WITHDRAWAL_QUOTE_WINDOW_SEC } from './config.js';
import { findTreasuryPaymentsByMemo, type TreasuryPayment } from './stellar.js';

// ─── Withdrawal rate lock (R4) ──────────────────────────────────────────────────────
// A withdrawal's INR is agreed when the customer CONFIRMS (before any payment instructions are shown) and frozen in
// an immutable row. Any later payout uses exactly that amount: no feed, guard or oracle is consulted again. Every
// on-chain payment for the withdrawal is recorded and classified against the quote, using the ledger-close time of
// its inclusion (not when we noticed it). Only an 'accepted' payment pays out automatically; everything else is held
// for an operator and is NEVER silently repriced.

BigNumber.config({ ROUNDING_MODE: BigNumber.ROUND_HALF_UP });

export interface WithdrawalQuote {
  id: string; transactionId: string; amountUsdc: string; inrPerUsdc: string; grossInr: string; feeInr: string; amountInr: string;
  rateSource: string; memo: string; lockedAt: Date; expiresAt: Date;
}
const toQuote = (r: any): WithdrawalQuote => ({
  id: String(r.id), transactionId: r.transaction_id, amountUsdc: r.amount_usdc, inrPerUsdc: r.inr_per_usdc, grossInr: r.gross_inr,
  feeInr: r.fee_inr, amountInr: r.amount_inr, rateSource: r.rate_source, memo: r.memo, lockedAt: r.locked_at, expiresAt: r.expires_at,
});

export async function getQuote(transactionId: string): Promise<WithdrawalQuote | null> {
  const { rows } = await pool.query('SELECT * FROM nordstern.withdrawal_quotes WHERE transaction_id = $1', [transactionId]);
  return rows[0] ? toQuote(rows[0]) : null;
}

export const isExpired = (q: WithdrawalQuote, now = new Date()) => q.expiresAt.getTime() <= now.getTime();

export interface QuoteTerms {
  transactionId: string; amountUsdc: string; memo: string;
  inrPerUsdc: string; grossInr: string; feeInr: string; amountInr: string; rateSource: string;
  audit?: { referenceInrPerUsdc?: string | null; deviationBps?: number | null; guardStatus?: string; guardMode?: string };
}

/**
 * Lock the quote — at most ONE per transaction, ever. Concurrent/duplicate confirmations all get the SAME row
 * (the first writer's terms); a later caller can never replace or alter it. `created` says whether THIS call won.
 */
export async function lockQuote(t: QuoteTerms, windowSec = WITHDRAWAL_QUOTE_WINDOW_SEC): Promise<{ quote: WithdrawalQuote; created: boolean }> {
  const a = t.audit ?? {};
  const ins = await pool.query(
    `INSERT INTO nordstern.withdrawal_quotes
       (transaction_id, amount_usdc, inr_per_usdc, gross_inr, fee_inr, amount_inr, rate_source, memo, expires_at,
        reference_inr_per_usdc, deviation_bps, guard_status, guard_mode)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(secs => $9), $10,$11,$12,$13)
     ON CONFLICT (transaction_id) DO NOTHING RETURNING *`,
    [t.transactionId, t.amountUsdc, t.inrPerUsdc, t.grossInr, t.feeInr, t.amountInr, t.rateSource, t.memo, windowSec,
     a.referenceInrPerUsdc ?? null, a.deviationBps ?? null, a.guardStatus ?? null, a.guardMode ?? null],
  );
  if (ins.rows[0]) return { quote: toQuote(ins.rows[0]), created: true };
  return { quote: (await getQuote(t.transactionId))!, created: false };
}

// ─── Classification (pure) ────────────────────────────────────────────────────────
export type Classification = 'accepted' | 'late' | 'partial' | 'overpaid' | 'before_quote' | 'no_quote' | 'duplicate';
/** Tolerance between the ledger clock and our DB clock when asking "was this paid before the quote existed?". */
export const CLOCK_SKEW_MS = 5_000;

export function classifyPayment(
  quote: Pick<WithdrawalQuote, 'amountUsdc' | 'lockedAt' | 'expiresAt'> | null,
  payment: { amountUsdc: string; paidAt: Date },
  acceptedAlready: boolean,
): { classification: Classification; detail: Record<string, unknown> } {
  const detail: Record<string, unknown> = { paidAt: payment.paidAt.toISOString(), received: payment.amountUsdc };
  if (!quote) return { classification: 'no_quote', detail };
  Object.assign(detail, { quoted: quote.amountUsdc, lockedAt: quote.lockedAt.toISOString(), expiresAt: quote.expiresAt.toISOString() });
  if (acceptedAlready) return { classification: 'duplicate', detail };
  if (payment.paidAt.getTime() < quote.lockedAt.getTime() - CLOCK_SKEW_MS) return { classification: 'before_quote', detail };
  if (payment.paidAt.getTime() > quote.expiresAt.getTime()) return { classification: 'late', detail };   // inclusive deadline
  const cmp = new BigNumber(payment.amountUsdc).comparedTo(quote.amountUsdc);
  if (cmp === null) return { classification: 'partial', detail };            // unparseable: hold, never pay
  if (cmp < 0) return { classification: 'partial', detail };
  if (cmp > 0) return { classification: 'overpaid', detail };
  return { classification: 'accepted', detail };
}

export interface Receipt {
  hash: string; transactionId: string; amountUsdc: string; paidAt: Date; classification: Classification;
  reviewStatus: 'none' | 'open' | 'approved' | 'rejected'; approvedInr: string | null; quoteId: string | null;
}
const toReceipt = (r: any): Receipt => ({
  hash: r.stellar_tx_hash, transactionId: r.transaction_id, amountUsdc: r.amount_usdc, paidAt: r.paid_at,
  classification: r.classification, reviewStatus: r.review_status, approvedInr: r.approved_inr, quoteId: r.quote_id == null ? null : String(r.quote_id),
});

/**
 * Record a payment seen on chain. IDEMPOTENT by Stellar tx hash (duplicate callbacks / re-scans return the original
 * classification), and serialised per withdrawal so two concurrent scans can never both accept a payment.
 */
export async function recordPayment(transactionId: string, p: TreasuryPayment): Promise<Receipt> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`withdrawal:${transactionId}`]);
    const existing = (await client.query('SELECT * FROM nordstern.withdrawal_receipts WHERE stellar_tx_hash = $1', [p.hash])).rows[0];
    if (existing) { await client.query('COMMIT'); return toReceipt(existing); }
    const q = (await client.query('SELECT * FROM nordstern.withdrawal_quotes WHERE transaction_id = $1', [transactionId])).rows[0];
    const quote = q ? toQuote(q) : null;
    const accepted = (await client.query(
      `SELECT 1 FROM nordstern.withdrawal_receipts WHERE transaction_id = $1 AND classification = 'accepted'`, [transactionId])).rows.length > 0;
    const { classification, detail } = classifyPayment(quote, { amountUsdc: p.amount, paidAt: new Date(p.paidAt) }, accepted);
    const { rows } = await client.query(
      `INSERT INTO nordstern.withdrawal_receipts
         (stellar_tx_hash, transaction_id, quote_id, amount_usdc, paid_at, classification, detail, review_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [p.hash, transactionId, quote?.id ?? null, p.amount, p.paidAt, classification, JSON.stringify(detail),
       classification === 'accepted' ? 'none' : 'open'],
    );
    await client.query('COMMIT');
    return toReceipt(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * One Horizon scan for ALL the given withdrawals; persists + classifies every payment found (oldest first, so the
 * earliest qualifying payment is the accepted one). Returns receipts grouped by transaction id.
 */
export async function settleWithdrawals(txs: Array<{ id: string; memo: string }>): Promise<Map<string, Receipt[]>> {
  const byMemo = new Map<string, string>();
  for (const t of txs) byMemo.set(t.memo, t.id);
  const payments = (await findTreasuryPaymentsByMemo([...byMemo.keys()])).sort((a, b) => a.paidAt.localeCompare(b.paidAt));
  const out = new Map<string, Receipt[]>();
  for (const p of payments) {
    const id = byMemo.get(p.memo);
    if (!id) continue;
    (out.get(id) ?? out.set(id, []).get(id)!).push(await recordPayment(id, p));
  }
  return out;
}

export async function receiptsFor(transactionId: string): Promise<Receipt[]> {
  const { rows } = await pool.query('SELECT * FROM nordstern.withdrawal_receipts WHERE transaction_id = $1 ORDER BY paid_at', [transactionId]);
  return rows.map(toReceipt);
}

/** What may be paid, and why. Only an accepted payment or an operator-approved one. null → nothing payable. */
export interface Payable { usdc: string; inr: string; basis: 'quote' | 'operator'; receiptHash: string }
export async function payableFor(transactionId: string): Promise<Payable | null> {
  const quote = await getQuote(transactionId);
  for (const r of await receiptsFor(transactionId)) {
    if (r.classification === 'accepted' && quote) return { usdc: r.amountUsdc, inr: quote.amountInr, basis: 'quote', receiptHash: r.hash };
    if (r.reviewStatus === 'approved') {
      const inr = r.approvedInr ?? quote?.amountInr;
      if (inr) return { usdc: r.amountUsdc, inr, basis: 'operator', receiptHash: r.hash };
    }
  }
  return null;
}

// ─── Operator review ──────────────────────────────────────────────────────────────
const INR_RE = /^\d{1,12}(\.\d{1,2})?$/;
export class ReviewError extends Error { constructor(public code: 'not_found' | 'not_open' | 'invalid' | 'conflict', msg: string) { super(msg); } }

export async function listOpenReviews() {
  const { rows } = await pool.query(
    `SELECT r.*, q.amount_inr AS quoted_inr, q.amount_usdc AS quoted_usdc, q.expires_at
       FROM nordstern.withdrawal_receipts r LEFT JOIN nordstern.withdrawal_quotes q ON q.id = r.quote_id
      WHERE r.review_status = 'open' ORDER BY r.detected_at`);
  return rows.map((r) => ({ hash: r.stellar_tx_hash, transactionId: r.transaction_id, classification: r.classification, receivedUsdc: r.amount_usdc,
    paidAt: r.paid_at, quotedUsdc: r.quoted_usdc, quotedInr: r.quoted_inr, quoteExpiresAt: r.expires_at, detail: r.detail }));
}

/**
 * Operator decision. `approve` makes the payment payable: at the LOCKED amount by default (late / overpaid), or at an
 * explicit `inrAmount` the operator chose (REQUIRED when there is no quote or the payment was partial — we never invent
 * a price for funds nobody agreed a rate for). A withdrawal is paid out at most once regardless (payout claim).
 */
export async function resolveReview(hash: string, d: { action: 'approve' | 'reject'; inrAmount?: string; by: string; note?: string }): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = (await client.query('SELECT * FROM nordstern.withdrawal_receipts WHERE stellar_tx_hash = $1 FOR UPDATE', [hash])).rows[0];
    if (!r) throw new ReviewError('not_found', 'no such payment');
    if (r.review_status !== 'open') throw new ReviewError('not_open', `payment is already ${r.review_status}`);
    if (d.action === 'approve') {
      if (d.inrAmount !== undefined && !INR_RE.test(d.inrAmount)) throw new ReviewError('invalid', 'inrAmount must be a positive amount with at most 2 decimals');
      if (d.inrAmount !== undefined && new BigNumber(d.inrAmount).lte(0)) throw new ReviewError('invalid', 'inrAmount must be greater than zero');
      const needsExplicit = r.classification === 'no_quote' || r.classification === 'partial' || r.classification === 'before_quote' || r.classification === 'duplicate';
      if (needsExplicit && d.inrAmount === undefined) throw new ReviewError('invalid', `a ${r.classification} payment has no agreed rate: supply inrAmount explicitly`);
      const clash = (await client.query(
        `SELECT 1 FROM nordstern.withdrawal_receipts WHERE transaction_id = $1 AND stellar_tx_hash <> $2
            AND (classification = 'accepted' OR review_status = 'approved')`, [r.transaction_id, hash])).rows.length > 0;
      const paid = (await client.query('SELECT 1 FROM nordstern.withdrawal_payouts WHERE transaction_id = $1', [r.transaction_id])).rows.length > 0;
      if (clash || paid) throw new ReviewError('conflict', 'this withdrawal already has an accepted/approved payment or a payout');
      const q = (await client.query('SELECT amount_inr FROM nordstern.withdrawal_quotes WHERE id = $1', [r.quote_id])).rows[0];
      await client.query(
        `UPDATE nordstern.withdrawal_receipts SET review_status='approved', approved_inr=$2, resolved_by=$3, resolution_note=$4, resolved_at=now() WHERE stellar_tx_hash=$1`,
        [hash, d.inrAmount ?? q?.amount_inr ?? null, d.by, d.note ?? null]);
    } else {
      await client.query(
        `UPDATE nordstern.withdrawal_receipts SET review_status='rejected', resolved_by=$2, resolution_note=$3, resolved_at=now() WHERE stellar_tx_hash=$1`,
        [hash, d.by, d.note ?? null]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
