import BigNumber from 'bignumber.js';
import { pool } from './db.js';
import { WITHDRAWAL_QUOTE_WINDOW_SEC } from './config.js';
import type { InboundPayment } from './treasuryLedger.js';
import { writeAudit } from './audit.js';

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
  audit?: { referenceInrPerUsdc?: string | null; referenceAsOf?: string | null; deviationBps?: number | null; guardStatus?: string; guardMode?: string };
}

/**
 * Lock the quote — at most ONE per transaction, ever. Concurrent/duplicate confirmations all get the SAME row
 * (the first writer's terms); a later caller can never replace or alter it. `created` says whether THIS call won.
 */
export async function lockQuote(t: QuoteTerms, windowSec = WITHDRAWAL_QUOTE_WINDOW_SEC): Promise<{ quote: WithdrawalQuote; created: boolean }> {
  const a = t.audit ?? {};
  // ON CONFLICT DO NOTHING (no target): ANY unique violation (this transaction already quoted, OR the memo is taken) is
  // skipped rather than raised mid-race; the check below distinguishes the two.
  const ins = await pool.query(
    `INSERT INTO nordstern.withdrawal_quotes
       (transaction_id, amount_usdc, inr_per_usdc, gross_inr, fee_inr, amount_inr, rate_source, memo, expires_at,
        reference_inr_per_usdc, deviation_bps, guard_status, guard_mode, reference_as_of)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(secs => $9), $10,$11,$12,$13,$14)
     ON CONFLICT DO NOTHING RETURNING *`,
    [t.transactionId, t.amountUsdc, t.inrPerUsdc, t.grossInr, t.feeInr, t.amountInr, t.rateSource, t.memo, windowSec,
     a.referenceInrPerUsdc ?? null, a.deviationBps ?? null, a.guardStatus ?? null, a.guardMode ?? null, a.referenceAsOf ?? null],
  );
  if (ins.rows[0]) return { quote: toQuote(ins.rows[0]), created: true };
  const existing = await getQuote(t.transactionId);
  // No row for THIS transaction although the insert was skipped: the memo belongs to a different withdrawal. Refuse (never mix payments).
  if (!existing) throw Object.assign(new Error('withdrawal memo collision'), { code: '23505' });
  return { quote: existing, created: false };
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
  operationId: string; hash: string; transactionId: string; amountUsdc: string; paidAt: Date; classification: Classification;
  reviewStatus: 'none' | 'open' | 'approved' | 'rejected'; approvedInr: string | null; quoteId: string | null;
}
const toReceipt = (r: any): Receipt => ({
  operationId: r.operation_id, hash: r.stellar_tx_hash, transactionId: r.transaction_id, amountUsdc: r.amount_usdc, paidAt: r.paid_at,
  classification: r.classification, reviewStatus: r.review_status, approvedInr: r.approved_inr, quoteId: r.quote_id == null ? null : String(r.quote_id),
});

/** USDC the customer paid beyond what they agreed (or the whole payment, for a duplicate). Tracked apart from the payout. */
export function excessOf(classification: Classification, quotedUsdc: string | null, receivedUsdc: string): { kind: 'overpaid' | 'duplicate'; amount: string } | null {
  if (classification === 'duplicate') return { kind: 'duplicate', amount: new BigNumber(receivedUsdc).toFixed(7) };
  if (classification === 'no_quote' || classification === 'partial' || quotedUsdc === null) return null;
  const diff = new BigNumber(receivedUsdc).minus(quotedUsdc);
  return diff.gt(0) ? { kind: 'overpaid', amount: diff.toFixed(7) } : null;
}

/**
 * Record ONE on-chain payment OPERATION. IDEMPOTENT by operation id (duplicate callbacks / re-scans return the original
 * classification), and serialised per withdrawal so two concurrent scans can never both accept a payment. A transaction
 * carrying several payments yields several receipts: each is judged on its own.
 */
export async function recordPayment(transactionId: string, p: InboundPayment): Promise<Receipt> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`withdrawal:${transactionId}`]);
    const existing = (await client.query('SELECT * FROM nordstern.withdrawal_receipts WHERE operation_id = $1', [p.operationId])).rows[0];
    if (existing) { await client.query('COMMIT'); return toReceipt(existing); }
    const q = (await client.query('SELECT * FROM nordstern.withdrawal_quotes WHERE transaction_id = $1', [transactionId])).rows[0];
    const quote = q ? toQuote(q) : null;
    const accepted = (await client.query(
      `SELECT 1 FROM nordstern.withdrawal_receipts WHERE transaction_id = $1 AND classification = 'accepted'`, [transactionId])).rows.length > 0;
    const { classification, detail } = classifyPayment(quote, { amountUsdc: p.amount, paidAt: new Date(p.paidAt) }, accepted);
    // A duplicate has nothing to decide about the PAYOUT (it can never be paid out): only its funds need a disposition.
    const review = classification === 'accepted' || classification === 'duplicate' ? 'none' : 'open';
    const { rows } = await client.query(
      `INSERT INTO nordstern.withdrawal_receipts
         (operation_id, stellar_tx_hash, transaction_id, quote_id, amount_usdc, paid_at, classification, detail, review_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [p.operationId, p.hash, transactionId, quote?.id ?? null, p.amount, p.paidAt, classification, JSON.stringify(detail), review]);
    const ex = excessOf(classification, quote?.amountUsdc ?? null, p.amount);
    if (ex) {
      await client.query(
        `INSERT INTO nordstern.withdrawal_excess (operation_id, transaction_id, kind, excess_usdc) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [p.operationId, transactionId, ex.kind, ex.amount]);
    }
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
 * Match stored inbound payments to withdrawals and classify the ones not yet judged. Matching is by MEMO against the
 * quote table with NO age limit — a payment that turns up days late (or was ingested long before) is still found and
 * reconciled. `legacy` maps memo → transaction for in-flight withdrawals that have no quote (reviewed as no_quote).
 */
export async function reconcileInbound(legacy: Map<string, string> = new Map()): Promise<Map<string, Receipt[]>> {
  const memos = [...legacy.keys()];
  const { rows } = await pool.query(
    `SELECT i.*, q.transaction_id AS quote_tx
       FROM nordstern.treasury_inbound i
       LEFT JOIN nordstern.withdrawal_quotes q ON q.memo = i.memo
      WHERE i.memo IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM nordstern.withdrawal_receipts r WHERE r.operation_id = i.operation_id)
        AND (q.transaction_id IS NOT NULL OR i.memo = ANY($1::text[]))
      ORDER BY i.paid_at, i.operation_id`, [memos]);
  const out = new Map<string, Receipt[]>();
  for (const r of rows) {
    const txId: string = r.quote_tx ?? legacy.get(r.memo);
    const receipt = await recordPayment(txId, {
      operationId: r.operation_id, hash: r.tx_hash, memo: r.memo, amount: r.amount_usdc, paidAt: new Date(r.paid_at).toISOString(),
      pagingToken: r.paging_token, source: r.source });
    (out.get(txId) ?? out.set(txId, []).get(txId)!).push(receipt);
  }
  return out;
}

export async function receiptsFor(transactionId: string): Promise<Receipt[]> {
  const { rows } = await pool.query('SELECT * FROM nordstern.withdrawal_receipts WHERE transaction_id = $1 ORDER BY paid_at, operation_id', [transactionId]);
  return rows.map(toReceipt);
}

/**
 * What may be paid, and why. Only an accepted payment or an operator-approved one — and never more USDC than the quote
 * covers: anything beyond it is EXCESS, tracked separately (withdrawal_excess), not part of the agreed payout.
 */
export interface Payable { usdc: string; inr: string; basis: 'quote' | 'operator'; receiptHash: string; operationId: string }
export async function payableFor(transactionId: string): Promise<Payable | null> {
  const quote = await getQuote(transactionId);
  const covered = (received: string) => (quote && new BigNumber(received).gt(quote.amountUsdc) ? quote.amountUsdc : received);
  for (const r of await receiptsFor(transactionId)) {
    if (r.classification === 'accepted' && quote) return { usdc: r.amountUsdc, inr: quote.amountInr, basis: 'quote', receiptHash: r.hash, operationId: r.operationId };
    if (r.reviewStatus === 'approved') {
      const inr = r.approvedInr ?? quote?.amountInr;
      if (inr) return { usdc: covered(r.amountUsdc), inr, basis: 'operator', receiptHash: r.hash, operationId: r.operationId };
    }
  }
  return null;
}

// ─── Operator review ──────────────────────────────────────────────────────────────
const INR_RE = /^\d{1,12}(\.\d{1,2})?$/;
export const REVIEW_REASONS = ['customer_contacted', 'amount_verified_on_chain', 'rate_agreed_with_customer', 'late_goodwill', 'funds_not_received', 'duplicate_request', 'operator_correction', 'other'] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];
export const MIN_NOTE_LEN = 10;
export class ReviewError extends Error { constructor(public code: 'not_found' | 'not_open' | 'invalid' | 'conflict' | 'forbidden', msg: string) { super(msg); } }

export interface Actor { id: string; role: string }
/** Roles allowed to move money / decide on received funds. */
export const MONEY_ROLES = ['owner', 'admin'];
const needActor = (a: Actor) => { if (!MONEY_ROLES.includes(a.role)) throw new ReviewError('forbidden', 'only an owner or admin may resolve withdrawal payments'); };
function needReason(reason: unknown, note: unknown): { reason: ReviewReason; note: string } {
  if (!REVIEW_REASONS.includes(reason as ReviewReason)) throw new ReviewError('invalid', `reason must be one of: ${REVIEW_REASONS.join(', ')}`);
  const n = typeof note === 'string' ? note.trim() : '';
  if (n.length < MIN_NOTE_LEN) throw new ReviewError('invalid', `a note of at least ${MIN_NOTE_LEN} characters explaining the decision is required`);
  return { reason: reason as ReviewReason, note: n.slice(0, 500) };
}

export async function listOpenReviews() {
  const { rows } = await pool.query(
    `SELECT r.*, q.amount_inr AS quoted_inr, q.amount_usdc AS quoted_usdc, q.expires_at
       FROM nordstern.withdrawal_receipts r LEFT JOIN nordstern.withdrawal_quotes q ON q.id = r.quote_id
      WHERE r.review_status = 'open' ORDER BY r.detected_at`);
  return rows.map((r) => ({ operationId: r.operation_id, hash: r.stellar_tx_hash, transactionId: r.transaction_id, classification: r.classification, receivedUsdc: r.amount_usdc,
    paidAt: r.paid_at, quotedUsdc: r.quoted_usdc, quotedInr: r.quoted_inr, quoteExpiresAt: r.expires_at, detail: r.detail }));
}

/**
 * Operator decision about whether a held payment may be PAID OUT. Requires an owner/admin, a coded reason and a written
 * note; the decision and its audit record commit together. `approve` pays at the LOCKED amount by default (only when the
 * USDC received covers it), or an explicit `inrAmount` where there was no agreed rate (partial / no quote / before quote /
 * late-and-different). Never allowed for a duplicate: duplicates and excess are handled by resolveExcess.
 */
export async function resolveReview(operationId: string, d: { action: 'approve' | 'reject'; inrAmount?: string; reason: unknown; note: unknown; actor: Actor }): Promise<void> {
  needActor(d.actor);
  const { reason, note } = needReason(d.reason, d.note);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = (await client.query('SELECT * FROM nordstern.withdrawal_receipts WHERE operation_id = $1 FOR UPDATE', [operationId])).rows[0];
    if (!r) throw new ReviewError('not_found', 'no such payment');
    if (r.classification === 'duplicate') throw new ReviewError('invalid', 'a duplicate payment is never paid out; resolve its funds via withdrawal excess');
    if (r.review_status !== 'open') throw new ReviewError('not_open', `payment is already ${r.review_status}`);
    let approvedInr: string | null = null;
    if (d.action === 'approve') {
      if (d.inrAmount !== undefined && (!INR_RE.test(d.inrAmount) || new BigNumber(d.inrAmount).lte(0))) throw new ReviewError('invalid', 'inrAmount must be a positive amount with at most 2 decimals');
      const q = (await client.query('SELECT amount_inr, amount_usdc FROM nordstern.withdrawal_quotes WHERE id = $1', [r.quote_id])).rows[0];
      // The locked INR may only be applied to a payment that actually covers the locked USDC.
      const coversQuote = !!q && new BigNumber(r.amount_usdc).gte(q.amount_usdc);
      if (!coversQuote && d.inrAmount === undefined) throw new ReviewError('invalid', `a ${r.classification} payment does not cover an agreed rate: supply inrAmount explicitly`);
      if (r.classification === 'no_quote' && d.inrAmount === undefined) throw new ReviewError('invalid', 'funds with no locked rate need an explicit inrAmount');
      const clash = (await client.query(
        `SELECT 1 FROM nordstern.withdrawal_receipts WHERE transaction_id = $1 AND operation_id <> $2
            AND (classification = 'accepted' OR review_status = 'approved')`, [r.transaction_id, operationId])).rows.length > 0;
      const paid = (await client.query('SELECT 1 FROM nordstern.withdrawal_payouts WHERE transaction_id = $1', [r.transaction_id])).rows.length > 0;
      if (clash || paid) throw new ReviewError('conflict', 'this withdrawal already has an accepted/approved payment or a payout');
      approvedInr = d.inrAmount ?? q?.amount_inr ?? null;
    }
    await client.query(
      `UPDATE nordstern.withdrawal_receipts SET review_status=$2, approved_inr=$3, resolved_by=$4, resolution_reason=$5, resolution_note=$6, resolved_at=now() WHERE operation_id=$1`,
      [operationId, d.action === 'approve' ? 'approved' : 'rejected', approvedInr, d.actor.id, reason, note]);
    await writeAudit(`withdrawal.review.${d.action}`,
      `tx=${r.transaction_id} op=${operationId} class=${r.classification} received=${r.amount_usdc}${approvedInr ? ` inr=${approvedInr}` : ''} reason=${reason} note=${JSON.stringify(note)} role=${d.actor.role}`,
      d.actor.id, client);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ─── Excess funds & duplicates: never part of the agreed payout ───────────────────
export async function listOpenExcess() {
  const { rows } = await pool.query(
    `SELECT x.*, r.stellar_tx_hash, r.paid_at, r.amount_usdc AS received FROM nordstern.withdrawal_excess x
       JOIN nordstern.withdrawal_receipts r ON r.operation_id = x.operation_id WHERE x.status = 'open' ORDER BY x.created_at`);
  return rows.map((x) => ({ id: String(x.id), operationId: x.operation_id, hash: x.stellar_tx_hash, transactionId: x.transaction_id, kind: x.kind,
    excessUsdc: x.excess_usdc, receivedUsdc: x.received, paidAt: x.paid_at }));
}

/** Decide what happens to excess/duplicate USDC: refunded (give the on-chain refund tx hash) or retained. Audited. */
export async function resolveExcess(id: string, d: { disposition: 'refunded' | 'retained'; refundTxHash?: string; reason: unknown; note: unknown; actor: Actor }): Promise<void> {
  needActor(d.actor);
  const { reason, note } = needReason(d.reason, d.note);
  if (d.disposition === 'refunded' && !/^[0-9a-f]{64}$/i.test(d.refundTxHash ?? '')) throw new ReviewError('invalid', 'a refund needs the 64-hex Stellar transaction hash of the refund');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const x = (await client.query('SELECT * FROM nordstern.withdrawal_excess WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!x) throw new ReviewError('not_found', 'no such excess record');
    if (x.status !== 'open') throw new ReviewError('not_open', `already ${x.status}`);
    await client.query(
      `UPDATE nordstern.withdrawal_excess SET status=$2, refund_tx_hash=$3, reason=$4, note=$5, resolved_by=$6, resolved_at=now() WHERE id=$1`,
      [id, d.disposition, d.refundTxHash ?? null, reason, note, d.actor.id]);
    await writeAudit(`withdrawal.excess.${d.disposition}`,
      `tx=${x.transaction_id} op=${x.operation_id} kind=${x.kind} excess=${x.excess_usdc}${d.refundTxHash ? ` refund=${d.refundTxHash}` : ''} reason=${reason} note=${JSON.stringify(note)} role=${d.actor.role}`,
      d.actor.id, client);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
