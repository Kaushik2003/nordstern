import { pool } from './db.js';
import { assetId } from './config.js';
import { fetchTransaction, patchTransaction } from './platform.js';
import { writeAudit } from './audit.js';
import { assertTreasuryReserve, sendUsdc, findTreasuryPayment, findContractTransfer, isContractAccount, UnconfirmedTransferError } from './stellar.js';

// ─── Deposit release: Transfer-After-Commit (outbox) ────────────────────────────
// The deposit money-move used to be: send USDC on Stellar, THEN record the outcome
// in the (external) Anchor Platform DB. A crash in that window left funds sent with
// no local record and no automatic recovery — a stuck transaction a naive operator
// could re-run into a double-spend.
//
// This module makes the release durable and idempotent:
//   1. Claim a row in `nordstern.deposit_releases` (status 'submitting') BEFORE any
//      money moves — the authoritative local record of intent. The claim is atomic,
//      so it is also the universal double-send guard across every deposit provider.
//   2. Send USDC carrying a deterministic memo, but first ask the chain whether that
//      exact transfer already landed (findTreasuryPayment) — so a retry adopts the
//      prior transfer instead of sending a second one.
//   3. Record the hash locally ('submitted'), complete the Platform tx, mark
//      'completed'. A reconciler resolves anything left mid-flight by a crash.
//
// The reconciler waits STALE_MS before touching a row, which is far longer than a
// Stellar ledger close: any transfer that truly reached the network is therefore
// already visible on-chain before we'd ever consider re-driving, so re-drive can
// only resubmit transfers that never landed. That window is what makes automatic
// recovery safe.

export interface ReleaseParams {
  transactionId: string;
  destination: string;
  usdcAmount: string;
  inrAmount: string;
  inrPerUsdc: string;
  rateSource: string;
  memo: string;
}

export type ExecuteOutcome =
  | { kind: 'released'; hash: string }   // we sent (or adopted) the transfer and completed
  | { kind: 'already'; hash: string }    // a prior attempt already settled it
  | { kind: 'in_flight' };               // another caller owns the live send; not ready

const RECONCILE_MS = 30_000;
const STALE_SECONDS = 25;   // grace before the reconciler acts on a row (≫ ledger close)
// A Soroban (contract-account) transfer is submitted asynchronously: it has a 30 s deadline and we wait up to 45 s for
// confirmation. The reconciler must not touch such a row while the send may still be in flight or able to land.
const STALE_SECONDS_CONTRACT = 90;
const MAX_ATTEMPTS = 5;     // stop auto-re-driving a persistently failing release

// ── Atomic claim ────────────────────────────────────────────────────────────────
// INSERT the intent, or reclaim a previously 'failed' row. Returns 'claimed' when we
// own the release; 'busy' (with the current status/hash) when someone else does or
// it is already done. The `WHERE status='failed'` on the conflict path is what makes
// this a single-winner claim: an existing submitting/submitted/completed row is left
// untouched and yields no returned row.
const depositLock = (client: { query: (q: string, v?: unknown[]) => Promise<unknown> }, txId: string) =>
  client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`deposit:${txId}`]);

async function claimReleaseSlot(
  p: ReleaseParams,
): Promise<{ kind: 'claimed' } | { kind: 'busy'; status: string; hash: string | null }> {
  // Same per-deposit lock as refundDeposit: a refund and a claim can never interleave, so exactly one of
  // "deliver on-chain" / "refund the fiat" can ever win.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await depositLock(client, p.transactionId);
    if ((await client.query('SELECT 1 FROM nordstern.deposit_refunds WHERE transaction_id = $1', [p.transactionId])).rows.length > 0) {
      await client.query('COMMIT');
      return { kind: 'busy', status: 'refunded', hash: null };
    }
    const { rows } = await client.query(
      `INSERT INTO nordstern.deposit_releases
         (transaction_id, destination, amount_usdc, amount_inr, inr_per_usdc, rate_source, memo, status, attempts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'submitting',1)
       ON CONFLICT (transaction_id) DO UPDATE
         SET status='submitting', attempts = deposit_releases.attempts + 1, updated_at = now()
         WHERE deposit_releases.status = 'failed'
       RETURNING status`,
      [p.transactionId, p.destination, p.usdcAmount, p.inrAmount, p.inrPerUsdc, p.rateSource, p.memo],
    );
    if (rows.length > 0) { await client.query('COMMIT'); return { kind: 'claimed' }; }
    const { rows: cur } = await client.query(
      `SELECT status, stellar_tx_hash FROM nordstern.deposit_releases WHERE transaction_id = $1`, [p.transactionId]);
    await client.query('COMMIT');
    return { kind: 'busy', status: cur[0]?.status ?? 'unknown', hash: cur[0]?.stellar_tx_hash ?? null };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

async function markSubmitted(txId: string, hash: string): Promise<void> {
  await pool.query(
    `UPDATE nordstern.deposit_releases SET status='submitted', stellar_tx_hash=$2, updated_at=now() WHERE transaction_id=$1`,
    [txId, hash],
  );
}

// Contract-account (Soroban) sends cannot carry a memo, so the signed transaction's hash is recorded BEFORE it is sent.
// A hash on a 'submitting'/'failed' row therefore means "may or may not have landed" — never "landed".
async function markSendingHash(txId: string, hash: string): Promise<void> {
  await pool.query(`UPDATE nordstern.deposit_releases SET stellar_tx_hash=$2, updated_at=now() WHERE transaction_id=$1`, [txId, hash]);
}

/** Has this release's money already left? Classic: by memo. Contract: by the recorded transaction hash. */
async function alreadyOnChain(p: ReleaseParams, recordedHash: string | null): Promise<{ hash: string } | null> {
  if (!isContractAccount(p.destination)) return findTreasuryPayment(p.destination, p.usdcAmount, p.memo);
  return recordedHash ? findContractTransfer(recordedHash, p.destination, p.usdcAmount) : null;
}

async function markCompleted(txId: string, hash?: string): Promise<void> {
  await pool.query(
    `UPDATE nordstern.deposit_releases
        SET status='completed', stellar_tx_hash=COALESCE($2, stellar_tx_hash), updated_at=now()
      WHERE transaction_id=$1`,
    [txId, hash ?? null],
  );
}

async function markFailed(txId: string, message: string): Promise<void> {
  await pool.query(
    `UPDATE nordstern.deposit_releases SET status='failed', last_error=$2, updated_at=now() WHERE transaction_id=$1`,
    [txId, message.slice(0, 500)],
  );
}

// Complete the Anchor Platform transaction — idempotently (skip if already done, so
// a retry / reconcile never fights the AP over a settled tx).
async function completeApTransaction(p: ReleaseParams, hash: string): Promise<void> {
  const tx = await fetchTransaction(p.transactionId).catch(() => null);
  if (tx?.status === 'completed') return;
  await patchTransaction(p.transactionId, {
    status: 'completed',
    amount_in:  { amount: p.inrAmount,  asset: 'iso4217:INR' },
    amount_out: { amount: p.usdcAmount, asset: assetId() },
    amount_fee: { amount: '0',          asset: assetId() },
    stellar_transactions: [{ id: hash }],
  });
}

// ── The one safe way to release a deposit ───────────────────────────────────────
export async function executeRelease(p: ReleaseParams, opts: { afterStale?: boolean } = {}): Promise<ExecuteOutcome> {
  const priorRow = isContractAccount(p.destination)
    ? (await pool.query('SELECT stellar_tx_hash, updated_at FROM nordstern.deposit_releases WHERE transaction_id=$1', [p.transactionId])).rows[0]
    : undefined;
  const claim = await claimReleaseSlot(p);

  if (claim.kind === 'busy') {
    if (claim.status === 'completed' && claim.hash) return { kind: 'already', hash: claim.hash };
    if (claim.status === 'submitted' && claim.hash) {
      // Sent, but AP completion may not have landed (crash between the two) — finish it.
      await completeApTransaction(p, claim.hash);
      await markCompleted(p.transactionId);
      return { kind: 'already', hash: claim.hash };
    }
    // 'submitting' (or unknown): a concurrent caller owns the live send. The
    // reconciler / that caller will finish it; report not-ready to the user path.
    return { kind: 'in_flight' };
  }

  // We own the claim — move the money.
  await patchTransaction(p.transactionId, { status: 'pending_anchor' }).catch(() => {}); // observability only
  try {
    await assertTreasuryReserve(p.usdcAmount);
    // Idempotent send: adopt an already-landed transfer (crash/retry), else submit.
    const existing = await alreadyOnChain(p, priorRow?.stellar_tx_hash ?? null);
    if (!existing && priorRow?.stellar_tx_hash && !opts.afterStale && Date.now() - new Date(priorRow.updated_at).getTime() < STALE_SECONDS_CONTRACT * 1000) {
      // A previous contract transfer may still be able to land (30 s deadline): never send a second one yet.
      await pool.query(`UPDATE nordstern.deposit_releases SET status='failed', last_error='previous contract transfer may still land; waiting', updated_at=updated_at WHERE transaction_id=$1`, [p.transactionId]);
      return { kind: 'in_flight' };
    }
    const hash = existing ? existing.hash : await sendUsdc(p.destination, p.usdcAmount, p.memo, isContractAccount(p.destination) ? (h) => markSendingHash(p.transactionId, h) : undefined);
    await markSubmitted(p.transactionId, hash);   // durable: hash recorded BEFORE AP completion
    await completeApTransaction(p, hash);
    await markCompleted(p.transactionId);
    return { kind: 'released', hash };
  } catch (err) {
    await markFailed(p.transactionId, err instanceof Error ? err.message : String(err));
    // The transfer was SENT and may well have landed: do not surface it as a failure (releaseDeposit would mark the AP
    // transaction 'error' for a customer who may already be paid). The reconciler resolves it from the recorded hash.
    if (err instanceof UnconfirmedTransferError) return { kind: 'in_flight' };
    throw err;   // releaseDeposit patches AP → 'error' and surfaces to the caller
  }
}

// ── Reconciler ──────────────────────────────────────────────────────────────────
// Resolve any release left non-terminal by a crash. Runs once at startup and on an
// interval. For each stale row: ask the chain; if the transfer landed, make the
// world consistent (complete AP + row); if it never landed, re-drive (bounded by
// MAX_ATTEMPTS) — safe because the STALE window guarantees a real submit is already
// visible on-chain.
export async function reconcileDepositReleases(): Promise<void> {
  const { rows } = await pool.query(
    `SELECT transaction_id, destination, amount_usdc, amount_inr, inr_per_usdc, rate_source, memo, status, stellar_tx_hash, attempts
       FROM nordstern.deposit_releases
      WHERE status IN ('submitting','submitted','failed')
        AND updated_at < now() - make_interval(secs => CASE WHEN destination LIKE 'C%' THEN $2::int ELSE $1::int END)`,
    [STALE_SECONDS, STALE_SECONDS_CONTRACT],
  );
  for (const r of rows) {
    await reconcileOne(r).catch((err) =>
      console.error(`[reconcile] ${r.transaction_id}:`, err instanceof Error ? err.message : err),
    );
  }
}

async function reconcileOne(r: Record<string, any>): Promise<void> {
  const p: ReleaseParams = {
    transactionId: r.transaction_id,
    destination: r.destination,
    usdcAmount: r.amount_usdc,
    inrAmount: r.amount_inr,
    inrPerUsdc: r.inr_per_usdc,
    rateSource: r.rate_source,
    memo: r.memo,
  };

  // Did the transfer land? A recorded hash is authoritative; otherwise ask the chain.
  const contract = isContractAccount(p.destination);
  const onchain: { hash: string } | null = r.stellar_tx_hash && (!contract || r.status === 'submitted')
    ? { hash: r.stellar_tx_hash }                                   // classic: a recorded hash is authoritative. Contract: only after 'submitted'
    : await alreadyOnChain(p, r.stellar_tx_hash ?? null);

  if (onchain) {
    await completeApTransaction(p, onchain.hash);
    await markCompleted(p.transactionId, onchain.hash);
    console.log(`[reconcile] ${p.transactionId} settled on-chain (${onchain.hash}) → completed`);
    return;
  }

  if (r.attempts >= MAX_ATTEMPTS) {
    // DEFINITIVE failure: after bounded attempts, with the chain checked each time, nothing landed. Stop (no more sends),
    // make it visible, and hand it to an operator: a terminal 'needs_review' state, the customer's AP transaction set to
    // 'error' with a clear message, and an audit record. Resolution: operator verifies on-chain, then EITHER re-drives
    // (redriveRelease, reasoned + audited) once the cause is fixed, OR refunds the fiat (existing refund action).
    await pool.query(`UPDATE nordstern.deposit_releases SET status='needs_review', last_error=COALESCE(last_error,'') || ' | exhausted auto-recovery', updated_at=now() WHERE transaction_id=$1`, [p.transactionId]);
    await patchTransaction(p.transactionId, { status: 'error', message: 'We could not deliver your tokens automatically. Our team has been alerted and will complete or refund this deposit.' }).catch(() => {});
    await writeAudit('deposit.release.needs_review', `tx=${p.transactionId} dest=${p.destination} usdc=${p.usdcAmount} attempts=${r.attempts} hash=${r.stellar_tx_hash ?? 'none'}`, 'system').catch(() => {});
    console.error(`[reconcile] ${p.transactionId} exhausted auto-recovery (${r.attempts} attempts) — needs_review`);
    return;
  }

  // No on-chain transfer and within budget → re-drive. Mark reclaimable first so
  // executeRelease's claim (which only reclaims 'failed' rows) can take it.
  console.warn(`[reconcile] ${p.transactionId} not on-chain (attempt ${r.attempts}) — re-driving`);
  if (r.status !== 'failed') await markFailed(p.transactionId, 'reconciler re-drive');
  await executeRelease(p, { afterStale: true }).catch((e) =>
    console.error(`[reconcile] re-drive ${p.transactionId} failed:`, e instanceof Error ? e.message : e),
  );
}

export function startReleaseReconciler(): void {
  console.log(`[reconcile] deposit release reconciler every ${RECONCILE_MS / 1000}s (stale > ${STALE_SECONDS}s)`);
  setInterval(() => {
    reconcileDepositReleases().catch((e) =>
      console.error('[reconcile] tick error:', e instanceof Error ? e.message : e),
    );
  }, RECONCILE_MS);
}

// ── Operator resolution of a deposit that could not be delivered ─────────────────────────────────────────
export async function listDepositReviews() {
  const { rows } = await pool.query(`SELECT transaction_id, destination, amount_usdc, amount_inr, attempts, stellar_tx_hash, last_error, updated_at FROM nordstern.deposit_releases WHERE status='needs_review' ORDER BY updated_at`);
  return rows.map((r) => ({ transactionId: r.transaction_id, destination: r.destination, amountUsdc: r.amount_usdc, amountInr: r.amount_inr, attempts: r.attempts, lastHash: r.stellar_tx_hash, lastError: r.last_error, at: r.updated_at }));
}
/**
 * Re-drive a 'needs_review' release after the operator fixed the cause (e.g. deployed the asset contract, funded the treasury).
 * Authorised (owner/admin), reasoned, audited. Safe against a double send: the release first asks the chain about the last
 * recorded transfer and adopts it if it landed; otherwise a fresh attempt budget is granted.
 */
export async function redriveRelease(transactionId: string, d: { actor: { id: string; role: string }; reason: string; note: string }): Promise<ExecuteOutcome> {
  if (!['owner', 'admin'].includes(d.actor.role)) throw Object.assign(new Error('only an owner or admin may re-drive a release'), { code: 'forbidden' });
  if (!d.reason || (d.note ?? '').trim().length < 10) throw Object.assign(new Error('a reason and a note of at least 10 characters are required'), { code: 'invalid' });
  const { rows } = await pool.query(`SELECT * FROM nordstern.deposit_releases WHERE transaction_id=$1`, [transactionId]);
  const r = rows[0];
  if (!r || r.status !== 'needs_review') throw Object.assign(new Error(r?.status === 'refunded' ? 'this deposit was refunded: it can never be delivered' : 'this release is not awaiting review'), { code: 'not_open' });
  await pool.query(`UPDATE nordstern.deposit_releases SET status='failed', attempts=0, updated_at=now() WHERE transaction_id=$1`, [transactionId]);
  await writeAudit('deposit.release.redrive', `tx=${transactionId} reason=${d.reason} note=${JSON.stringify(d.note.trim().slice(0, 300))} role=${d.actor.role}`, d.actor.id);
  return executeRelease({ transactionId, destination: r.destination, usdcAmount: r.amount_usdc, inrAmount: r.amount_inr, inrPerUsdc: r.inr_per_usdc, rateSource: r.rate_source, memo: r.memo }, { afterStale: true });
}

// ── Refund ⟂ delivery: never both ─────────────────────────────────────────────────────────────────────────
export class RefundError extends Error { constructor(public code: 'delivered' | 'in_flight' | 'unverifiable' | 'forbidden' | 'invalid', m: string) { super(m); } }

/**
 * Authorise a FIAT refund for a deposit, guaranteeing the tokens will not (also) be delivered. Under the per-deposit lock the
 * release machinery also takes: refuse if the transfer was or may still be delivered; otherwise record a tombstone that makes it
 * impossible to claim, send or re-drive this deposit afterwards (reconciler and operator re-drive included). Refuses whenever the
 * chain cannot be consulted: when unsure, no refund. Idempotent. The operator then refunds the fiat through the payment provider.
 */
export async function refundDeposit(transactionId: string, d: { actor: { id: string; role: string }; reason: string; note: string }): Promise<{ alreadyRefunded: boolean }> {
  if (!['owner', 'admin'].includes(d.actor.role)) throw new RefundError('forbidden', 'only an owner or admin may refund a deposit');
  if (!d.reason?.trim() || (d.note ?? '').trim().length < 10) throw new RefundError('invalid', 'a reason and a note of at least 10 characters are required');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await depositLock(client, transactionId);
    if ((await client.query('SELECT 1 FROM nordstern.deposit_refunds WHERE transaction_id = $1', [transactionId])).rows.length > 0) { await client.query('COMMIT'); return { alreadyRefunded: true }; }
    const r = (await client.query('SELECT * FROM nordstern.deposit_releases WHERE transaction_id = $1', [transactionId])).rows[0];
    if (r) {
      if (r.status === 'completed' || r.status === 'submitted') throw new RefundError('delivered', 'the tokens were already delivered on-chain: refunding the fiat as well would pay the customer twice');
      const contract = isContractAccount(r.destination);
      const ageSec = (Date.now() - new Date(r.updated_at).getTime()) / 1000;
      if (r.status === 'submitting' && ageSec < (contract ? STALE_SECONDS_CONTRACT : STALE_SECONDS)) throw new RefundError('in_flight', 'a delivery is in flight: wait for it to settle or fail');
      // 'submitting' (stale), 'failed', 'needs_review': a transfer may have landed without us knowing. Ask the chain; when it cannot answer, refuse.
      let landed: { hash: string } | null;
      try { landed = await alreadyOnChain({ transactionId, destination: r.destination, usdcAmount: r.amount_usdc, inrAmount: r.amount_inr, inrPerUsdc: r.inr_per_usdc, rateSource: r.rate_source, memo: r.memo }, r.stellar_tx_hash ?? null); }
      catch { throw new RefundError('unverifiable', 'the chain could not be consulted, so it cannot be proven that nothing was delivered: not refunding'); }
      if (landed) throw new RefundError('delivered', `a transfer to the customer landed on-chain (${landed.hash}): complete the deposit instead of refunding`);
      if (contract && r.stellar_tx_hash && ageSec < STALE_SECONDS_CONTRACT) throw new RefundError('in_flight', 'a recorded transfer may still land (30 s deadline): retry shortly');
      await client.query(`UPDATE nordstern.deposit_releases SET status='refunded', last_error=COALESCE(last_error,'') || ' | refunded', updated_at=now() WHERE transaction_id=$1`, [transactionId]);
    }
    await client.query('INSERT INTO nordstern.deposit_refunds (transaction_id, refunded_by, reason, note, release_status) VALUES ($1,$2,$3,$4,$5)',
      [transactionId, d.actor.id, d.reason.trim().slice(0, 60), d.note.trim().slice(0, 500), r?.status ?? null]);
    await writeAudit('deposit.refund.authorised', `tx=${transactionId} release=${r?.status ?? 'none'} reason=${d.reason.trim().slice(0, 60)} note=${JSON.stringify(d.note.trim().slice(0, 300))} role=${d.actor.role}`, d.actor.id, client as never);
    await client.query('COMMIT');
    return { alreadyRefunded: false };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}
