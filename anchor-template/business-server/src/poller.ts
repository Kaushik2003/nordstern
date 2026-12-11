import { listTransactions, patchTransaction, fetchTransaction } from './platform.js';
import { assetId } from './config.js';
import { payout } from './adapters/index.js';
import { pool } from './db.js';
import { generateMemo } from './stellar.js';
import { payableFor, settleWithdrawals } from './withdrawalQuotes.js';

// ─── Withdrawal poller (off-ramp) ──────────────────────────────────────────────
// The AP Observer moves a withdrawal to `pending_anchor` once the user's USDC
// arrives (matched by memo). This poller disburses INR via the PayoutProvider and
// completes, recording the FX (USDC in → INR out).
//
// AT-MOST-ONCE payout: the AP's `status` query filter is unreliable (it returns
// every status, verified against the running v4.4.0), so we CANNOT rely on it to
// stop re-processing — nor on the AP status transition "sticking". Every payout is
// therefore guarded by a durable claim in `nordstern.withdrawal_payouts`: a
// withdrawal is claimed before any fiat moves, so a re-listed or crash-replayed
// withdrawal can never be disbursed twice. Mirror of the deposit outbox (DEC-007).

const POLL_MS = 10_000;

// A SEP-24 session that never completes should not linger as "In Progress" forever. Any
// deposit/withdrawal still awaiting the user's action (incomplete / pending_user_transfer_start)
// older than this is expired → the customer sees "Couldn't complete", and it drops out of the
// active list. Safe: these statuses precede any money movement, so expiring one moves no funds.
const SESSION_MAX_MS = 5 * 60_000;              // 5 minutes
const REAP_STATUSES = new Set(['incomplete', 'pending_user_transfer_start']);

// Atomic single-claim: INSERT the intent, or reclaim a 'failed' row. Returns 'claimed' when we own the payout;
// 'in_flight' when another tick owns it; or 'completed' (with the prior reference) when it was already paid.
// The amounts returned are the STORED ones: the first claim fixes the agreed amount and a retry reuses it exactly
// (a reclaimed 'failed' row keeps its original amount_inr — nothing is ever recomputed).
type Claim =
  | { kind: 'claimed'; usdc: string; inr: string }
  | { kind: 'in_flight' }
  | { kind: 'completed'; reference: string | null; usdc: string; inr: string };
async function claimWithdrawalPayout(txId: string, usdcAmount: string, inrAmount: string): Promise<Claim> {
  const { rows } = await pool.query(
    `INSERT INTO nordstern.withdrawal_payouts (transaction_id, amount_usdc, amount_inr, status)
     VALUES ($1, $2, $3, 'processing')
     ON CONFLICT (transaction_id) DO UPDATE
       SET status='processing', updated_at=now()
       WHERE withdrawal_payouts.status = 'failed'
     RETURNING amount_usdc, amount_inr`,
    [txId, usdcAmount, inrAmount],
  );
  if (rows.length > 0) return { kind: 'claimed', usdc: rows[0].amount_usdc, inr: rows[0].amount_inr };

  const { rows: cur } = await pool.query(
    `SELECT status, reference, amount_usdc, amount_inr FROM nordstern.withdrawal_payouts WHERE transaction_id=$1`, [txId],
  );
  if (cur[0]?.status === 'completed') return { kind: 'completed', reference: cur[0].reference ?? null, usdc: cur[0].amount_usdc, inr: cur[0].amount_inr };
  return { kind: 'in_flight' };
}

const markWithdrawalPaid = (txId: string, ref: string | null) =>
  pool.query(`UPDATE nordstern.withdrawal_payouts SET status='completed', reference=$2, updated_at=now() WHERE transaction_id=$1`, [txId, ref]);
const markWithdrawalFailed = (txId: string, msg: string) =>
  pool.query(`UPDATE nordstern.withdrawal_payouts SET status='failed', last_error=$2, updated_at=now() WHERE transaction_id=$1`, [txId, msg.slice(0, 500)]);

// Idempotently reflect a completed payout in the Platform tx (skip if already done).
async function completeInAp(txId: string, usdcAmount: string, inrAmount: string): Promise<void> {
  const tx = await fetchTransaction(txId).catch(() => null);
  if (tx?.status === 'completed') return;
  // An AP transaction that already reached another terminal state (e.g. expired before a late payment was approved)
  // cannot be completed; the fiat is paid and recorded in withdrawal_payouts — don't loop on an impossible patch.
  if (tx && ['expired', 'error', 'refunded', 'no_market', 'too_small', 'too_large'].includes(tx.status)) {
    console.warn(`[withdrawal] ${txId} paid but AP status is '${tx.status}' — not patching`);
    return;
  }
  await patchTransaction(txId, {
    status: 'completed',
    amount_in:  { amount: usdcAmount, asset: assetId() },       // USDC received
    amount_out: { amount: inrAmount,  asset: 'iso4217:INR' },   // INR paid out
    amount_fee: { amount: '0',        asset: assetId() },
  });
}

const heldLoggedAt = new Map<string, number>();
function holdNotice(txId: string): void {
  const now = Date.now();
  if (now - (heldLoggedAt.get(txId) ?? 0) < 10 * 60_000) return;
  heldLoggedAt.set(txId, now);
  console.warn(`[withdrawal] ${txId} held: no accepted or operator-approved payment (see /admin/withdrawal-reviews) — not paying`);
}

// Exported for money-flow tests (R6 M3). Behaviorally unchanged — this is the
// at-most-once payout unit the poller drives per pending withdrawal.
export async function processWithdrawal(tx: Record<string, any>): Promise<void> {
  // The payable amount is NEVER priced here. It is, in order of precedence:
  //  1. an amount already agreed by a previous claim (legacy or retry) — preserved exactly;
  //  2. the immutable locked quote, if an on-chain payment was accepted against it (inside the window);
  //  3. an amount an operator explicitly approved after review.
  // Anything else (no quote, partial, late, over-paid…) is HELD for review — funds are never silently repriced.
  const prior = (await pool.query('SELECT amount_usdc, amount_inr FROM nordstern.withdrawal_payouts WHERE transaction_id=$1', [tx.id])).rows[0];
  let agreed: { usdc: string; inr: string };
  if (prior) {
    agreed = { usdc: prior.amount_usdc, inr: prior.amount_inr };
  } else {
    let payable = await payableFor(tx.id);
    if (!payable) {
      // The AP can advance a withdrawal without us having seen the on-chain payment: verify it ourselves.
      await settleWithdrawals([{ id: tx.id, memo: generateMemo(tx.id) }]);
      payable = await payableFor(tx.id);
    }
    if (!payable) { holdNotice(tx.id); return; }
    agreed = { usdc: payable.usdc, inr: payable.inr };
  }

  // Claim BEFORE any fiat moves — the durable at-most-once guard.
  const claim = await claimWithdrawalPayout(tx.id, agreed.usdc, agreed.inr);
  if (claim.kind === 'in_flight') return;
  if (claim.kind === 'completed') {
    // Already paid; a prior AP patch may have failed — self-heal without re-paying.
    await completeInAp(tx.id, claim.usdc, claim.inr);
    return;
  }
  const usdcAmount = claim.usdc, inrAmount = claim.inr;   // the STORED, agreed amounts (identical on every retry)

  console.log(`[withdrawal] ${tx.id}: received ${usdcAmount} USDC → paying ₹${inrAmount}`);
  let result;
  try {
    result = await payout.disburse({ transactionId: tx.id, inrAmount, usdcAmount, destination: tx.destination_account });
  } catch (err) {
    await markWithdrawalFailed(tx.id, err instanceof Error ? err.message : String(err));
    throw err;
  }

  if (result.status !== 'completed') {
    // Never complete a withdrawal whose fiat payout hasn't confirmed. Mark 'failed'
    // so the next tick can re-drive it (the claim reclaims 'failed' rows).
    await markWithdrawalFailed(tx.id, `payout ${result.status}: ${result.message ?? ''}`);
    console.log(`[withdrawal] ${tx.id} payout=${result.status} (${result.message ?? ''}) — left pending`);
    return;
  }

  // Record the payout as done BEFORE the AP patch, so a crash in between can't cause
  // a re-pay (next tick sees 'completed' → self-heals the AP patch only).
  await markWithdrawalPaid(tx.id, result.reference ?? null);
  await completeInAp(tx.id, usdcAmount, inrAmount);
  console.log(`[withdrawal] ${tx.id} → completed (ref ${result.reference ?? 'n/a'})`);
}

// ── Self-detection: pending_user_transfer_start → pending_anchor ────────────────
// Normally the AP's HorizonPaymentObserver advances the withdrawal; this catches what it can't, AND classifies every
// on-chain payment against the locked quote (exact / partial / over / late / no quote) using the ledger-close time of
// its inclusion. Only an exact, on-time payment advances the withdrawal; the rest become operator reviews.
// Quoted withdrawals whose AP session has since EXPIRED stay scanned for LATE_SCAN_MS so a late payment is flagged, not lost.
const LATE_SCAN_MS = 24 * 3_600_000;
export async function detectIncomingWithdrawals(): Promise<void> {
  const records = await listTransactions({ sep: '24' });
  const quoted = new Set((await pool.query(
    `SELECT transaction_id FROM nordstern.withdrawal_quotes WHERE expires_at > now() - make_interval(secs => $1)`, [LATE_SCAN_MS / 1000])).rows.map((r) => r.transaction_id));
  const candidates = records.filter((r: any) => r.kind === 'withdrawal' &&
    (r.status === 'pending_user_transfer_start' || (r.status === 'expired' && quoted.has(r.id))));
  if (candidates.length === 0) return;
  const settled = await settleWithdrawals(candidates.map((t: any) => ({ id: t.id, memo: generateMemo(t.id) })));
  for (const tx of candidates) {
    try {
      const accepted = (settled.get(tx.id) ?? []).find((r) => r.classification === 'accepted');
      if (accepted && tx.status === 'pending_user_transfer_start') {
        await patchTransaction(tx.id, { status: 'pending_anchor' });
        console.log(`[withdrawal] ${tx.id} transfer ${accepted.hash} included in time → pending_anchor`);
      }
      for (const r of settled.get(tx.id) ?? []) {
        if (r.reviewStatus === 'open') console.warn(`[withdrawal] ${tx.id}: payment ${r.hash} is '${r.classification}' → operator review`);
      }
    } catch (err) {
      console.error(`[withdrawal] detect error on ${tx.id}:`, (err as Error).message);
    }
  }
}

// Expire sessions that have been awaiting the user's action for longer than SESSION_MAX_MS.
// Runs AFTER detection so a real-but-slightly-late transfer is picked up before it's reaped.
export async function reapStaleSessions(): Promise<void> {
  const records = await listTransactions({ sep: '24', order: 'desc' });
  const now = Date.now();
  const ids = records.filter((t: any) => REAP_STATUSES.has(t.status)).map((t: any) => t.id);
  if (ids.length === 0) return;
  const quotes = new Map((await pool.query('SELECT transaction_id, expires_at FROM nordstern.withdrawal_quotes WHERE transaction_id = ANY($1)', [ids])).rows
    .map((r) => [r.transaction_id as string, new Date(r.expires_at).getTime()]));
  const withPayments = new Set((await pool.query('SELECT DISTINCT transaction_id FROM nordstern.withdrawal_receipts WHERE transaction_id = ANY($1)', [ids])).rows
    .map((r) => r.transaction_id as string));
  for (const tx of records) {
    if (!REAP_STATUSES.has(tx.status)) continue;
    if (withPayments.has(tx.id)) continue;                       // funds seen on chain: never expire it out from under a review
    const quotedUntil = quotes.get(tx.id);
    if (quotedUntil !== undefined) {
      // A confirmed withdrawal lives for its quote's payment window (configurable), not the generic 5 minutes.
      if (now <= quotedUntil) continue;
    } else {
      const started = Date.parse(tx.started_at ?? tx.updated_at ?? '');
      if (!started || now - started < SESSION_MAX_MS) continue;
    }
    try {
      await patchTransaction(tx.id, {
        status: 'expired',
        message: quotedUntil !== undefined ? 'Quote expired — no payment received within the payment window.' : 'Session expired — no payment received within 5 minutes.',
      });
      console.log(`[reaper] ${tx.id} (${tx.kind}, ${tx.status}) expired`);
    } catch (err) {
      console.error(`[reaper] failed to expire ${tx.id}:`, (err as Error).message);
    }
  }
}

// Pay receipts that are payable (accepted in time, or operator-approved) but whose AP transaction is not in
// pending_anchor — e.g. an on-time payment that was only noticed after the AP session expired, or a late payment an
// operator approved. Driven from OUR records; the at-most-once payout claim makes overlap with the main loop harmless.
export async function payHeldReceipts(): Promise<void> {
  const { rows } = await pool.query(
    `SELECT DISTINCT r.transaction_id FROM nordstern.withdrawal_receipts r
      WHERE (r.classification = 'accepted' OR r.review_status = 'approved')
        AND NOT EXISTS (SELECT 1 FROM nordstern.withdrawal_payouts p WHERE p.transaction_id = r.transaction_id AND p.status = 'completed')`);
  for (const { transaction_id: id } of rows) {
    const tx = await fetchTransaction(id).catch(() => null);
    if (!tx || tx.status === 'pending_anchor') continue;         // the main loop handles pending_anchor
    if (tx.status === 'completed') continue;
    await processWithdrawal({ ...tx, id }).catch((err) => console.error(`[withdrawal] held-receipt error on ${id}:`, err.message));
  }
}

async function poll(): Promise<void> {
  try {
    // 1. Detect/classify user transfers (the AP Observer may not have advanced them, and may have seen partial/late ones).
    let detected = false;
    try { await detectIncomingWithdrawals(); detected = true; }
    catch (err) { console.error('[withdrawal] detection failed:', (err as Error).message); }

    // 1b. Expire abandoned sessions. ONLY after a successful detection pass, so a Horizon outage can never expire a
    //     withdrawal whose on-time payment we simply haven't seen yet.
    if (detected) await reapStaleSessions().catch((err) => console.error('[reaper] error:', (err as Error).message));

    // 2. Pay out anything now pending_anchor (at-most-once guarded).
    const records = await listTransactions({ sep: '24', status: 'pending_anchor' });
    // The AP status filter is unreliable — filter client-side. Only genuinely
    // pending_anchor withdrawals are candidates; completed/errored ones are excluded.
    const pending = records.filter((r: any) => r.kind === 'withdrawal' && r.status === 'pending_anchor');
    for (const tx of pending) {
      await processWithdrawal(tx).catch((err) =>
        console.error(`[withdrawal] error on ${tx.id}:`, err.message),
      );
    }

    // 3. Payable receipts whose AP transaction is not pending_anchor (late-noticed on-time payments, approved reviews).
    await payHeldReceipts();
  } catch (err) {
    console.error('[poller] error:', (err as Error).message);
  }
}

export function startWithdrawalPoller(): void {
  console.log(`[poller] withdrawal poller every ${POLL_MS / 1000}s`);
  setInterval(poll, POLL_MS);
}
