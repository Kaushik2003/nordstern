import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { writeAudit } from '../audit.js';
import { log } from '../logger.js';
import { assertTestnetOnly, qrpayConfig } from './config.js';
import { GaianProvider, gaianFromEnv } from './gaian/client.js';
import { MockQrPayProvider } from './mock.js';
import {
  ProviderAuthError, ProviderError, ProviderRateLimitedError, ProviderRejectedError, ProviderUnknownError,
  type ProviderOrder, type ProviderQuote, type QrPayProvider, type SandboxKycProfile,
} from './provider.js';
import { TxValidationError, confirmOnChain, hashOfXdr, horizonHttp, toStroops, validateSignedTx, validateUnsignedOrderTx, type HorizonLike, type OrderTerms, type ValidationContext } from './txValidator.js';

// ─── International QR payments: durable order management (G3) ──────────────────────────────────────────────────────────────
// A SEPARATE capability from the INR anchor flow (own tables, own states, own code path). TESTNET ONLY.
//
// Money-safety rules this file implements (each has tests):
//  • The order claim row is written BEFORE the provider call; one claim per (customer, quote). An ambiguous placeOrder (timeout/5xx) is NEVER retried:
//    the payment moves to `order_unknown` and is resolved by READING the provider's order list (rounded expiry + amount + currency + time window).
//    Zero matches after the quote expired => the order cannot exist (failed_unpaid); exactly one => adopted for tracking (not payable: we hold no
//    XDR for it); several => needs_review. We never guess between candidates.
//  • The provider's own `expiresAt` is the only expiry; orders without enough signing time left are refused; expired ones are never signed/submitted.
//  • Every state change is a conditional UPDATE (at-most-once) plus an event row, in one transaction.
//  • The server submits the customer-signed XDR only after re-validating it (content + signature + hash). The tx hash is persisted BEFORE submission;
//    an ambiguous submission is resolved by looking the hash up on Horizon, never by resubmitting.
//  • `verify` is called ONLY after the ledger independently shows exactly the expected payment, because a failed verify is terminal at the provider.
//  • Webhooks are never required: polling + reconciliation complete every lifecycle.
//  • Funds that left the wallet but did not settle go to operator review with honest wording: they MAY NOT BE RECOVERABLE; nothing promises a refund.

export class ServiceError extends Error { constructor(public code: string, message: string, public retryAfterSec?: number) { super(message); this.name = 'ServiceError'; } }

export interface QrDeps { provider: QrPayProvider; horizon: HorizonLike; now: () => number }
let deps: QrDeps | undefined;
/** Tests inject deterministic dependencies; production builds the testnet-only defaults lazily. */
export function configureQrPay(d: Partial<QrDeps> | undefined): void { deps = d ? { ...(deps ?? defaultDeps()), ...d } : undefined; }
function defaultDeps(): QrDeps {
  const c = qrpayConfig(); assertTestnetOnly(c);
  const provider: QrPayProvider = c.provider === 'gaian' ? gaianFromEnv() : new MockQrPayProvider();
  return { provider, horizon: horizonHttp(c.horizonUrl), now: () => Date.now() };
}
const D = (): QrDeps => (deps ??= defaultDeps());
/** The configured provider (for read-only parse calls from the HTTP layer). */
export const _provider = (): QrPayProvider => D().provider;

const ctxFor = (payer: string, minRemainingSec?: number): ValidationContext => {
  const c = qrpayConfig(); assertTestnetOnly(c);
  return { networkPassphrase: c.passphrase, usdcIssuer: c.usdcIssuer, payer, nowMs: D().now(), minRemainingSec: minRemainingSec ?? c.minSigningSec, maxFeeStroops: c.maxFeeStroops, maxPaymentUsdc: c.maxPaymentUsdc, depositAllowlist: c.depositAllowlist };
};

export const TERMINAL = ['completed', 'failed_unpaid', 'expired_unpaid', 'rejected', 'resolved'] as const;
const isTerminal = (s: string) => (TERMINAL as readonly string[]).includes(s);
const COLS = new Set(['state', 'provider_order_id', 'deposit_address', 'memo', 'settlement_amount', 'order_expires_at', 'unsigned_xdr', 'tx_hash', 'signed_xdr', 'ledger', 'onchain_at', 'provider_status', 'provider_label', 'verify_attempts', 'next_action_at', 'review_reason', 'review_resolution', 'resolved_by', 'resolved_note', 'resolved_at', 'last_error', 'beneficiary', 'lease_until', 'recovery_scans', 'last_scan_at', 'account_masked', 'bank_name', 'exchange_rate', 'quote_fees']);

export interface PaymentRow {
  id: string; customer_id: string; provider: string; provider_user_id: string; payer_address: string; state: string; country: string; qr_hash: string; beneficiary: string | null;
  fiat_amount: string; fiat_currency: string; quote_id: string; quote_expires_at: Date; settlement_amount: string | null; provider_order_id: string | null; deposit_address: string | null;
  memo: string | null; order_expires_at: Date | null; unsigned_xdr: string | null; tx_hash: string | null; signed_xdr: string | null; ledger: string | null; onchain_at: Date | null;
  provider_status: number | null; provider_label: string | null; verify_attempts: number; next_action_at: Date | null; review_reason: string | null; review_resolution: string | null;
  last_error: string | null; claimed_at: Date; created_at: Date; updated_at: Date;
  lease_until: Date | null; recovery_scans: number; last_scan_at: Date | null; account_masked: string | null; bank_name: string | null; exchange_rate: string | null; quote_fees: string | null;
}

const short = (s: unknown, n = 160) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);

/** One conditional state change + its event row, atomically. Returns false if the row was no longer in `from` (someone else moved it). */
async function transition(id: string, from: string | string[], to: string, patch: Record<string, unknown>, kind: string, detail?: string, client?: PoolClient): Promise<boolean> {
  const froms = Array.isArray(from) ? from : [from]; const keys = Object.keys(patch); for (const k of keys) if (!COLS.has(k)) throw new Error(`bad column ${k}`);
  const sets = ['state = $2', 'updated_at = $4', ...keys.map((k, i) => `${k} = $${i + 5}`)];
  const own = !client; const c = client ?? (await pool.connect());
  try {
    if (own) await c.query('BEGIN');
    const r = await c.query(`UPDATE nordstern.qr_payments SET ${sets.join(', ')} WHERE id = $1 AND state = ANY($3::text[]) RETURNING id`, [id, to, froms, new Date(D().now()), ...keys.map((k) => patch[k])]);
    if (r.rowCount === 0) { if (own) await c.query('ROLLBACK'); return false; }
    await c.query('INSERT INTO nordstern.qr_payment_events (payment_id, kind, from_state, to_state, detail) VALUES ($1,$2,$3,$4,$5)', [id, kind, froms.join('|'), to, short(detail)]);
    if (own) await c.query('COMMIT');
    return true;
  } catch (e) { if (own) await c.query('ROLLBACK').catch(() => {}); throw e; } finally { if (own) c.release(); }
}
const event = (id: string, kind: string, detail?: string) => pool.query('INSERT INTO nordstern.qr_payment_events (payment_id, kind, detail) VALUES ($1,$2,$3)', [id, kind, short(detail)]).then(() => undefined);
const load = async (id: string): Promise<PaymentRow | null> => (await pool.query('SELECT * FROM nordstern.qr_payments WHERE id = $1', [id])).rows[0] ?? null;
const termsOf = (r: PaymentRow): OrderTerms => ({ depositAddress: r.deposit_address!, memo: r.memo!, settlementAmount: r.settlement_amount!, expiresAt: r.order_expires_at!.toISOString() });
const review = (r: PaymentRow, from: string | string[], reason: string, detail?: string) => transition(r.id, from, 'needs_review', { review_reason: reason, last_error: short(detail) }, 'review', `${reason}${detail ? `: ${detail}` : ''}`);
const retryIn = (sec: number) => new Date(D().now() + sec * 1000);

// ─── payer / KYC (sandbox direct KYC; DIDIT reuse is NOT assumed) ────────────────────────────────────────────────────────
export async function ensurePayer(o: { customerId: string; address: string; kycProfile?: SandboxKycProfile; country?: string }): Promise<{ providerUserId: string; kycStatus: string }> {
  const { provider } = D(); let row = (await pool.query('SELECT * FROM nordstern.qr_payers WHERE customer_id = $1', [o.customerId])).rows[0];
  try {
    if (!row) {
      const { userId } = await provider.ensureUser();
      await pool.query('INSERT INTO nordstern.qr_payers (customer_id, provider, provider_user_id, wallet_address) VALUES ($1,$2,$3,NULL) ON CONFLICT (customer_id) DO NOTHING', [o.customerId, provider.name, userId]);
      row = (await pool.query('SELECT * FROM nordstern.qr_payers WHERE customer_id = $1', [o.customerId])).rows[0];
    }
    if (row.wallet_address !== o.address) { await provider.registerWallet(row.provider_user_id, o.address); await pool.query('UPDATE nordstern.qr_payers SET wallet_address = $2, updated_at = now() WHERE customer_id = $1', [o.customerId, o.address]); }
    if (o.kycProfile && row.kyc_status !== 'APPROVED') { const k = await provider.submitKyc(row.provider_user_id, o.kycProfile); await pool.query('UPDATE nordstern.qr_payers SET kyc_status = $2, updated_at = now() WHERE customer_id = $1', [o.customerId, short(k.status, 20)]); row.kyc_status = k.status; }
  } catch (e) { throw mapProviderError(e); }
  return { providerUserId: row.provider_user_id, kycStatus: row.kyc_status };
}

function mapProviderError(e: unknown): ServiceError {
  if (e instanceof ServiceError) return e;
  if (e instanceof ProviderRateLimitedError) return new ServiceError('rate_limited', 'The payment provider is busy. Try again shortly.', e.retryAfterSec);
  if (e instanceof ProviderRejectedError && e.code === 'NATIONALITY_REQUIRED') return new ServiceError('kyc_pending', 'Your identity check is still being processed. Try again in a few seconds.');
  if (e instanceof ProviderRejectedError) return new ServiceError(e.code === 'WALLET_TAKEN' ? 'wallet_in_use' : e.code === 'NATIONALITY_REQUIRED' ? 'kyc_pending' : (e.code ?? 'rejected').toLowerCase(), short(e.message));
  if (e instanceof ProviderAuthError) return new ServiceError('provider_misconfigured', 'The payment provider is not configured correctly.');
  if (e instanceof ProviderUnknownError) return new ServiceError('provider_unavailable', 'The payment provider is unavailable. Nothing was charged.');
  return e instanceof Error ? new ServiceError('error', short(e.message)) : new ServiceError('error', 'unexpected error');
}

// ─── start: quote -> claim -> place order (never retried when ambiguous) ───────────────────────────────────────────────────
export interface StartInput { customerId: string; payerAddress: string; qr: string; fiatAmount: number; country: string }

export async function startPayment(i: StartInput): Promise<PaymentRow> {
  const { provider } = D(); const c = qrpayConfig();
  if (!(i.fiatAmount > 0)) throw new ServiceError('invalid_amount', 'The amount must be positive');
  const payer = (await pool.query('SELECT * FROM nordstern.qr_payers WHERE customer_id = $1', [i.customerId])).rows[0];
  if (!payer) throw new ServiceError('payer_missing', 'Set up your payment profile first');
  if (payer.wallet_address !== i.payerAddress) throw new ServiceError('wallet_not_registered', 'This wallet is not registered for payments');
  const qrHash = crypto.createHash('sha256').update(i.qr).digest('hex');
  // Never open a SECOND live order for the same QR + amount: return the one in progress (prevents double payment from a double tap or retry).
  const existing = await liveFor(i.customerId, qrHash, i.fiatAmount); if (existing) return existing;
  await preflight(i.customerId, payer);                                              // cheap early refusal; the authoritative check is inside the locked claim
  let info; let quote: ProviderQuote;
  try {
    info = await provider.parseQr(i.qr, { country: i.country, userId: payer.provider_user_id });
    if (!info.isValid) throw new ServiceError('qr_invalid', 'This QR code is not valid');
    quote = await provider.quote({ userId: payer.provider_user_id, qr: i.qr, fiatAmount: i.fiatAmount, country: i.country, fromAddress: i.payerAddress });
  } catch (e) { throw mapProviderError(e); }
  // The order inherits the quote's expiry: refuse before claiming if there is not enough time to sign and submit.
  const quoteLeft = (Date.parse(quote.expiresAt) - D().now()) / 1000;
  if (!(quoteLeft >= c.minSigningSec + 5)) throw new ServiceError('quote_too_short', `Only ${Math.max(0, Math.floor(quoteLeft))}s are left on this quote. Please request a new one.`);
  try { toStroops(quote.settlementAmount); } catch { throw new ServiceError('quote_invalid', 'The quote amount is invalid'); }
  const { row, fresh } = await claim(i, payer, quote, qrHash, info);
  if (!fresh || row.state !== 'order_requested') return row;                         // an earlier/concurrent attempt already progressed: idempotent
  return placeOrderFor(row, quote);
}

const LIVE_STATES = `('awaiting_payment','submitting','submitted','submit_unknown','onchain_confirmed','verifying','processing')`;
async function liveFor(customerId: string, qrHash: string, fiat: number, c?: PoolClient): Promise<PaymentRow | null> {
  const q = `SELECT * FROM nordstern.qr_payments WHERE customer_id = $1 AND qr_hash = $2 AND fiat_amount = $3 AND state IN ${LIVE_STATES} AND (state <> 'awaiting_payment' OR order_expires_at > $4) ORDER BY created_at DESC LIMIT 1`;
  return ((await (c ?? pool).query(q, [customerId, qrHash, fiat, new Date(D().now())])).rows[0] as PaymentRow) ?? null;
}

type Q = { query: PoolClient['query'] | typeof pool.query };
/** A creation still being resolved blocks a new one. Must be evaluated BEFORE the live-payment lookup (states only move forward, so "nothing unresolved" then implies any earlier attempt is already visible as live). */
async function assertNoUnresolved(db: Q, customerId: string): Promise<void> {
  const open = await (db.query.bind(db) as typeof pool.query)(`SELECT 1 FROM nordstern.qr_payments WHERE customer_id = $1 AND state IN ('order_requested','order_unknown') LIMIT 1`, [customerId]);
  if (open.rowCount) throw new ServiceError('payment_unresolved', 'A previous payment attempt is still being confirmed. Please wait a moment.');
}
/** Provider back-off and the local velocity limit (we stay under the provider's 4 / minute). */
async function enforceLimits(db: Q, customerId: string, payer: { provider_user_id: string }): Promise<void> {
  const now = D().now(); const q = db.query.bind(db) as typeof pool.query;
  const blocked = (await q('SELECT blocked_until FROM nordstern.qr_payers WHERE customer_id = $1', [customerId])).rows[0]?.blocked_until as Date | null | undefined;
  if (blocked && blocked.getTime() > now) throw new ServiceError('rate_limited', 'The payment provider asked us to slow down. Try again shortly.', Math.ceil((blocked.getTime() - now) / 1000));
  const { rows } = await q(`SELECT claimed_at FROM nordstern.qr_payments WHERE provider_user_id = $1 AND claimed_at > $2 ORDER BY claimed_at ASC`, [payer.provider_user_id, new Date(now - 60_000)]);
  if (rows.length >= qrpayConfig().maxOrdersPerMinute) throw new ServiceError('rate_limited', 'Too many payments started in the last minute. Try again shortly.', Math.max(1, Math.ceil((rows[0].claimed_at.getTime() + 60_000 - now) / 1000)));
}
const preflight = async (customerId: string, payer: { provider_user_id: string }) => { await assertNoUnresolved(pool, customerId); await enforceLimits(pool, customerId, payer); };

async function claim(i: StartInput, payer: { provider: string; provider_user_id: string }, q: ProviderQuote, qrHash: string, info: { beneficiaryName?: string; bankName?: string; accountMasked?: string }): Promise<{ row: PaymentRow; fresh: boolean }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // ONE lock per customer serialises every instance of this server: limits, the live-payment check and the insert are atomic across processes.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`qrpay:${i.customerId}`]);
    const prior = await client.query('SELECT * FROM nordstern.qr_payments WHERE customer_id = $1 AND quote_id = $2', [i.customerId, q.quoteId]);
    if (prior.rows[0]) { await client.query('COMMIT'); return { row: prior.rows[0], fresh: false }; }
    await assertNoUnresolved(client, i.customerId);
    const live = await liveFor(i.customerId, qrHash, i.fiatAmount, client); if (live) { await client.query('COMMIT'); return { row: live, fresh: false }; }
    await enforceLimits(client, i.customerId, payer);
    const ins = await client.query(
      `INSERT INTO nordstern.qr_payments (customer_id, provider, provider_user_id, payer_address, state, country, qr_hash, fiat_amount, fiat_currency, quote_id, quote_expires_at, settlement_amount, claimed_at, updated_at, beneficiary, account_masked, bank_name, exchange_rate, quote_fees)
       VALUES ($1,$2,$3,$4,'order_requested',$5,$6,$7,$8,$9,$10,$11,$12,$12,$13,$14,$15,$16,$17) ON CONFLICT (customer_id, quote_id) DO NOTHING RETURNING *`,
      [i.customerId, payer.provider, payer.provider_user_id, i.payerAddress, i.country, qrHash, q.fiatAmount, q.fiatCurrency, q.quoteId, new Date(q.expiresAt), q.settlementAmount, new Date(D().now()),
        short(info.beneficiaryName, 80) || null, info.accountMasked ?? null, short(info.bankName, 80) || null, q.exchangeRate || null, JSON.stringify({ protocolFeeUsd: q.protocolFeeUsd, minimumFeeUsd: q.minimumFeeUsd, tenantFeeUsd: q.tenantFeeUsd })]);
    const row = ins.rows[0] as PaymentRow;
    await client.query(`INSERT INTO nordstern.qr_payment_events (payment_id, kind, to_state, detail) VALUES ($1,'claimed','order_requested',$2)`, [row.id, `quote ${q.quoteId.slice(0, 8)}`]);
    await client.query('COMMIT'); return { row, fresh: true };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

async function placeOrderFor(row: PaymentRow, quote: ProviderQuote): Promise<PaymentRow> {
  const { provider } = D(); let order: ProviderOrder;
  try { order = await provider.placeOrder(row.quote_id); }
  catch (e) {
    if (e instanceof ProviderUnknownError) {                                            // AMBIGUOUS: never retried. Read-only recovery follows.
      await transition(row.id, 'order_requested', 'order_unknown', { last_error: short(e.message) }, 'order_unknown', e.message);
      return (await recoverOrder(row.id)) ?? (await load(row.id))!;
    }
    if (e instanceof ProviderRateLimitedError) {                                         // 429 = definitively not executed
      await pool.query('UPDATE nordstern.qr_payers SET blocked_until = $2 WHERE customer_id = $1', [row.customer_id, retryIn(e.retryAfterSec)]);
      await transition(row.id, 'order_requested', 'failed_unpaid', { last_error: 'provider_rate_limited' }, 'rate_limited', `retry in ${e.retryAfterSec}s`);
      throw new ServiceError('rate_limited', 'The payment provider is busy. Try again shortly.', e.retryAfterSec);
    }
    if (e instanceof ProviderRejectedError && e.httpStatus === 409) {                    // "already submitted for this quote": it EXISTS; find it by reading
      await transition(row.id, 'order_requested', 'order_unknown', { last_error: 'conflict_existing_order' }, 'order_conflict', 'quote already consumed');
      return (await recoverOrder(row.id)) ?? (await load(row.id))!;
    }
    await transition(row.id, 'order_requested', 'failed_unpaid', { last_error: short(e instanceof ProviderError ? `${e.code}: ${e.message}` : (e as Error).message) }, 'order_rejected', (e as Error).message);
    throw mapProviderError(e);
  }
  return acceptOrder(row, order, quote);
}

async function acceptOrder(row: PaymentRow, order: ProviderOrder, quote: ProviderQuote): Promise<PaymentRow> {
  const terms: OrderTerms = { depositAddress: order.depositAddress, memo: order.memo, settlementAmount: order.settlementAmount, expiresAt: order.expiresAt };
  const base = { provider_order_id: order.orderId, deposit_address: order.depositAddress, memo: order.memo, settlement_amount: order.settlementAmount, order_expires_at: new Date(order.expiresAt), provider_status: order.status, provider_label: short(order.statusLabel, 40) };
  try {
    if (toStroops(order.settlementAmount) !== toStroops(quote.settlementAmount)) throw new TxValidationError('amount', 'the order amount differs from the quote');
    validateUnsignedOrderTx(order.encodedTransaction, terms, ctxFor(row.payer_address));
  } catch (e) {
    const why = e instanceof TxValidationError ? `${e.code}: ${e.message}` : short((e as Error).message);
    log.warn('qrpay: provider order rejected by validation', { payment: row.id, why });
    await transition(row.id, 'order_requested', 'rejected', { ...base, last_error: short(`tx_validation ${why}`) }, 'tx_validation_failed', why);
    throw new ServiceError(e instanceof TxValidationError && (e.code === 'insufficient_time' || e.code === 'expired') ? 'insufficient_time' : 'order_invalid', 'This payment could not be made safely and was not started.');
  }
  await transition(row.id, 'order_requested', 'awaiting_payment', { ...base, unsigned_xdr: order.encodedTransaction }, 'order_created', `order ${order.orderId.slice(0, 8)}`);
  return (await load(row.id))!;
}

// ─── recovery of an uncertain order creation (read-only; never re-places) ───────────────────────────────────────────────
const sec = (iso: string | Date) => Math.round((iso instanceof Date ? iso.getTime() : Date.parse(iso)) / 1000);
const dec = (s: string) => { const n = Number(s); return Number.isFinite(n) ? n : NaN; };

const SCAN_PAGE = 50, SCAN_MAX_PAGES = 10, RECOVERY_GRACE_MS = 60_000, RECOVERY_SCAN_GAP_MS = 30_000, RECOVERY_CONCLUSIVE_SCANS = 3, RECOVERY_GIVE_UP_MS = 30 * 60_000;

/** Read the provider's whole order list (all pages). `complete` is true ONLY if the end of the list was reached: a partial scan proves nothing. */
async function scanOrders(userId: string): Promise<{ orders: Awaited<ReturnType<QrPayProvider['listOrders']>>; complete: boolean }> {
  const orders: Awaited<ReturnType<QrPayProvider['listOrders']>> = [];
  for (let page = 1; page <= SCAN_MAX_PAGES; page++) {
    const batch = await D().provider.listOrders(userId, { page, pageSize: SCAN_PAGE }); orders.push(...batch);
    if (batch.length < SCAN_PAGE) return { orders, complete: true };
  }
  return { orders, complete: false };
}

export async function recoverOrder(id: string): Promise<PaymentRow | null> {
  const row = await load(id); if (!row || row.state !== 'order_unknown') return row;
  const now = D().now(); let scan;
  try { scan = await scanOrders(row.provider_user_id); }
  catch { if (now - row.claimed_at.getTime() > RECOVERY_GIVE_UP_MS) await review(row, 'order_unknown', 'order_unknown_unresolved', 'the provider could not be read for 30 minutes'); return load(id); }          // outage: stay unknown
  const adopted = (await pool.query(`SELECT provider_order_id FROM nordstern.qr_payments WHERE provider_order_id IS NOT NULL AND provider_user_id = $1`, [row.provider_user_id])).rows.map((r) => r.provider_order_id);
  const claimedMs = row.claimed_at.getTime();
  // ALL available attributes: same user, rounded expiry == rounded quote expiry (the order inherits it), exact fiat amount + currency, created after we claimed,
  // and not already attributed to another payment.
  const cands = scan.orders.filter((o) => !adopted.includes(o.orderId) && sec(o.expiresAt) === sec(row.quote_expires_at) && dec(o.fiatAmount) === dec(row.fiat_amount) && o.fiatCurrency === row.fiat_currency && Date.parse(o.createdAt) >= claimedMs - 2000);
  if (cands.length === 1) { await transition(id, 'order_unknown', 'failed_unpaid', { provider_order_id: cands[0]!.orderId, last_error: 'order_recovered_not_payable' }, 'order_recovered', `adopted ${cands[0]!.orderId.slice(0, 8)}; no signing material, will lapse unpaid`); return load(id); }
  if (cands.length > 1) { await review(row, 'order_unknown', 'order_recovery_ambiguous', `${cands.length} provider orders match`); return load(id); }
  // ZERO matches. Absence is NOT proof: lists can lag, be paginated, or be unavailable. It only counts after the quote (and so any order) has expired plus a grace period,
  // from COMPLETE scans, repeated several times with a gap between them. Otherwise it stays unknown, and after 30 minutes a human decides.
  if (!scan.complete || now <= row.quote_expires_at.getTime() + RECOVERY_GRACE_MS) return load(id);
  if (row.last_scan_at && now - row.last_scan_at.getTime() < RECOVERY_SCAN_GAP_MS) return load(id);
  const scans = row.recovery_scans + 1;
  if (scans >= RECOVERY_CONCLUSIVE_SCANS) await transition(id, 'order_unknown', 'failed_unpaid', { recovery_scans: scans, last_scan_at: new Date(now), last_error: 'order_not_created' }, 'order_not_created', `${scans} complete scans after expiry found no matching order`);
  else if (now - claimedMs > RECOVERY_GIVE_UP_MS) await review(row, 'order_unknown', 'order_unknown_unresolved', 'not conclusively resolved after 30 minutes');
  else await transition(id, 'order_unknown', 'order_unknown', { recovery_scans: scans, last_scan_at: new Date(now) }, 'recovery_scan', `empty complete scan ${scans}/${RECOVERY_CONCLUSIVE_SCANS}`);
  return load(id);
}

// ─── customer submits the signed transaction ───────────────────────────────────────────────────────────────────────────────
/** Test seam: lets a test hold every concurrent submitter after it has read the row, to force the race. Never set in production. */
export const _hooks: { afterLoad?: () => Promise<void> } = {};
export async function submitSigned(customerId: string, paymentId: string, signedXdr: string): Promise<PaymentRow> {
  const row = await load(paymentId); if (!row || row.customer_id !== customerId) throw new ServiceError('not_found', 'Payment not found');
  await _hooks.afterLoad?.();
  if (row.state !== 'awaiting_payment') throw new ServiceError('invalid_state', `This payment is ${row.state}`);
  let v;
  try { v = validateSignedTx(signedXdr, termsOf(row), ctxFor(row.payer_address, qrpayConfig().minSubmitSec), hashOfXdr(row.unsigned_xdr!, qrpayConfig().passphrase)); }
  catch (e) { throw new ServiceError(e instanceof TxValidationError && (e.code === 'expired' || e.code === 'insufficient_time') ? 'expired' : 'tx_invalid', e instanceof TxValidationError ? e.message : 'invalid transaction'); }
  // Persist the hash BEFORE sending, under a conditional claim: exactly one submitter wins.
  const won = await transition(row.id, 'awaiting_payment', 'submitting', { tx_hash: v.hash, signed_xdr: signedXdr }, 'submitting', `hash ${v.hash.slice(0, 12)}`);
  if (!won) throw new ServiceError('invalid_state', 'This payment is already being submitted');
  const { horizon } = D();
  try {
    const r = await horizon.submit(signedXdr);
    await transition(row.id, 'submitting', 'submitted', { ledger: r.ledger }, 'submitted', `ledger ${r.ledger}`);
  } catch (e) {
    if ((e as { ambiguous?: boolean }).ambiguous) { await transition(row.id, 'submitting', 'submit_unknown', { last_error: 'submission outcome unknown' }, 'submit_unknown', 'resolved by hash lookup, never by resubmitting'); }
    else {
      // A definitive rejection. Still look the hash up first: "already applied" also surfaces as a rejection.
      let landed = false; try { landed = !!(await horizon.getTransaction(v.hash)); } catch { /* unknown */ }
      if (landed) await transition(row.id, 'submitting', 'submitted', {}, 'submitted', 'rejected on resubmit but present on ledger');
      else await transition(row.id, 'submitting', 'failed_unpaid', { last_error: short(`submit_rejected ${(e as Error).message}`) }, 'submit_rejected', (e as Error).message);
    }
  }
  return (await load(row.id))!;
}
// ─── reconciliation steps (each idempotent; webhooks are never needed) ─────────────────────────────────────────────────
async function confirmChain(r: PaymentRow): Promise<void> {
  const { horizon } = D(); let chain;
  try { chain = await confirmOnChain(r.tx_hash!, termsOf(r), ctxFor(r.payer_address, 0), horizon); } catch { return; }       // Horizon unreachable: try later
  const from = ['submitted', 'submit_unknown', 'submitting'];
  switch (chain.kind) {
    case 'ok': await transition(r.id, from, 'onchain_confirmed', { ledger: chain.ledger, onchain_at: new Date(chain.closedAt), next_action_at: null }, 'onchain_confirmed', `ledger ${chain.ledger}`); return;
    case 'late': await review(r, from, 'late_payment_onchain', 'the payment landed after the provider expiry; not auto-verified'); return;
    case 'mismatch': await review(r, from, 'onchain_mismatch', chain.why); return;
    case 'failed_tx': await transition(r.id, from, 'failed_unpaid', { last_error: 'tx_failed_onchain' }, 'tx_failed', 'transaction failed on the ledger: no funds moved'); return;
    case 'not_found': {
      const past = D().now() > r.order_expires_at!.getTime() + 30_000;                    // the tx's maxTime <= expiry, so after this it can never land
      if (past) await transition(r.id, ['submit_unknown', 'submitting'], 'failed_unpaid', { last_error: 'tx_never_landed' }, 'tx_never_landed', 'not on the ledger and its time bounds have passed');
      else if (r.state === 'submitted' && D().now() - r.updated_at.getTime() > 5 * 60_000) await review(r, 'submitted', 'submitted_not_found', 'accepted by Horizon but not found after 5 minutes');
      return;
    }
  }
}

async function verifyWithProvider(r: PaymentRow): Promise<void> {
  const claimed = (await pool.query(`UPDATE nordstern.qr_payments SET state='verifying', verify_attempts = verify_attempts + 1, updated_at = $2 WHERE id=$1 AND state='onchain_confirmed' AND (next_action_at IS NULL OR next_action_at <= $2) RETURNING verify_attempts`, [r.id, new Date(D().now())])).rows[0];
  if (!claimed) return;
  await event(r.id, 'verifying', `attempt ${claimed.verify_attempts} (ledger already confirmed the exact payment)`);
  const { provider } = D();
  try {
    const v = await provider.verify(r.provider_order_id!, r.tx_hash!);
    if (v.status === 1) await transition(r.id, 'verifying', 'processing', { provider_status: 4, provider_label: 'verified', next_action_at: null }, 'verified', v.message);
    else if (v.status === 0) {
      if (claimed.verify_attempts >= 10) await review(r, 'verifying', 'verify_pending_timeout', 'provider still cannot see the transaction');
      else await transition(r.id, 'verifying', 'onchain_confirmed', { next_action_at: retryIn(5 * claimed.verify_attempts) }, 'verify_pending', v.message);
    } else await review(r, 'verifying', 'funds_sent_provider_failed', v.message ?? v.reasonCode ?? 'verification failed');
  } catch (e) {
    if (e instanceof ProviderRateLimitedError) await transition(r.id, 'verifying', 'onchain_confirmed', { next_action_at: retryIn(e.retryAfterSec) }, 'verify_rate_limited');
    else if (e instanceof ProviderRejectedError && e.httpStatus === 409) await transition(r.id, 'verifying', 'processing', { next_action_at: null }, 'verify_conflict', 'provider reports the order already advanced');
    else if (e instanceof ProviderAuthError) await transition(r.id, 'verifying', 'onchain_confirmed', { next_action_at: retryIn(60), last_error: 'provider_auth' }, 'verify_auth');
    else await transition(r.id, 'verifying', 'verifying', { next_action_at: retryIn(10), last_error: 'verify_outcome_unknown' }, 'verify_unknown');   // resolved by reading the order
  }
}

async function resolveVerifying(r: PaymentRow): Promise<void> {
  if (r.next_action_at && r.next_action_at.getTime() > D().now()) return;
  let s; try { s = await D().provider.getOrder(r.provider_order_id!); } catch { return; }
  if (s.status >= 2 || s.transactionHash) await transition(r.id, 'verifying', 'processing', { provider_status: s.status, provider_label: short(s.statusLabel, 40), next_action_at: null }, 'verified_by_read', s.statusLabel);
  else await transition(r.id, 'verifying', 'onchain_confirmed', { next_action_at: null }, 'verify_retry', 'order still awaiting deposit');
}

async function pollProvider(r: PaymentRow): Promise<void> {
  let s; try { s = await D().provider.getOrder(r.provider_order_id!); } catch { return; }
  const patch = { provider_status: s.status, provider_label: short(s.statusLabel, 40) };
  if (s.status === 10) await transition(r.id, 'processing', 'completed', patch, 'completed', s.statusLabel);
  else if ([20, 21, 22].includes(s.status)) await review(r, 'processing', 'funds_sent_provider_failed', `provider order ${s.statusLabel}`);
}

async function sweepAwaiting(r: PaymentRow): Promise<void> {
  if (D().now() > r.order_expires_at!.getTime()) { await transition(r.id, 'awaiting_payment', 'expired_unpaid', { last_error: 'expired_unpaid' }, 'expired', 'the order expired before it was paid'); return; }
  try { const s = await D().provider.getOrder(r.provider_order_id!); if ([20, 21, 22].includes(s.status)) await transition(r.id, 'awaiting_payment', 'failed_unpaid', { provider_status: s.status, last_error: `provider_${s.statusLabel}` }, 'provider_closed', s.statusLabel); } catch { /* later */ }
}

const LEASE_MS = 60_000;
export let lastReconcile: { at: number; examined: number } | null = null;
async function stepOne(r: PaymentRow): Promise<void> {
  try {
    switch (r.state) {
      case 'order_requested': if (D().now() - r.claimed_at.getTime() > 30_000 && (await transition(r.id, 'order_requested', 'order_unknown', { last_error: 'claim_stale' }, 'order_unknown', 'no response recorded: treated as ambiguous'))) await recoverOrder(r.id); break;
      case 'order_unknown': await recoverOrder(r.id); break;
      case 'awaiting_payment': await sweepAwaiting(r); break;
      case 'submitting': if (D().now() - r.updated_at.getTime() > 60_000) { await transition(r.id, 'submitting', 'submit_unknown', { last_error: 'crash_during_submit' }, 'submit_unknown', 'found mid-submission'); } break;
      case 'submitted': case 'submit_unknown': await confirmChain(r); break;
      case 'onchain_confirmed': await verifyWithProvider(r); break;
      case 'verifying': await resolveVerifying(r); break;
      case 'processing': await pollProvider(r); break;
    }
  } catch (e) { log.warn('qrpay: reconcile step failed', { payment: r.id, state: r.state, err: short((e as Error).message) }); }
  finally { await pool.query('UPDATE nordstern.qr_payments SET lease_until = NULL WHERE id = $1', [r.id]).catch(() => {}); }
}
/** Advance ONE payment now (the customer's "refresh"): same lease + conditional steps as the background pass, so it is safe next to it. */
export async function reconcileOne(customerId: string | null, id: string): Promise<PaymentRow | null> {
  const now = D().now();
  const { rows } = await pool.query(`UPDATE nordstern.qr_payments SET lease_until = $2 WHERE id = $1 AND ($4::text IS NULL OR customer_id = $4) AND state NOT IN ('completed','failed_unpaid','expired_unpaid','rejected','resolved','needs_review') AND (lease_until IS NULL OR lease_until < $3) RETURNING *`, [id, new Date(now + LEASE_MS), new Date(now), customerId]);
  if (rows[0]) await stepOne(rows[0] as PaymentRow);
  return load(id);
}
/**
 * Safe across several server instances and restarts: each pass LEASES a batch of open payments (FOR UPDATE SKIP LOCKED + lease_until), so two workers
 * never act on the same row at once; a crashed worker's lease simply expires. Every step below is additionally a conditional UPDATE, so even a
 * lease that expires mid-step cannot cause a double transition, double verify or double submit.
 */
export async function reconcileQrPayments(limit = 50): Promise<{ examined: number }> {
  const now = D().now();
  const { rows } = await pool.query(
    `UPDATE nordstern.qr_payments SET lease_until = $2 WHERE id IN (
       SELECT id FROM nordstern.qr_payments WHERE state NOT IN ('completed','failed_unpaid','expired_unpaid','rejected','resolved','needs_review') AND (lease_until IS NULL OR lease_until < $1)
       ORDER BY updated_at ASC LIMIT $3 FOR UPDATE SKIP LOCKED) RETURNING *`, [new Date(now), new Date(now + LEASE_MS), limit]);
  for (const r of rows as PaymentRow[]) await stepOne(r);
  lastReconcile = { at: D().now(), examined: rows.length };
  return { examined: rows.length };
}

// ─── operator review ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const REVIEW_DECISIONS = ['refunded_externally', 'confirmed_completed', 'closed_no_action'] as const;
export async function listReviews(): Promise<PaymentRow[]> { return (await pool.query(`SELECT * FROM nordstern.qr_payments WHERE state='needs_review' ORDER BY updated_at ASC LIMIT 200`)).rows; }
export async function resolveReview(id: string, d: { actor: { id: string; role: string }; decision: (typeof REVIEW_DECISIONS)[number]; reason: string; note: string }): Promise<void> {
  if (!['owner', 'admin'].includes(d.actor.role)) throw new ServiceError('forbidden', 'only an owner or admin may resolve a payment review');
  if (!REVIEW_DECISIONS.includes(d.decision)) throw new ServiceError('invalid', 'unknown decision');
  if (!d.reason?.trim() || (d.note ?? '').trim().length < 10) throw new ServiceError('invalid', 'a reason and a note of at least 10 characters are required');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ok = await transition(id, 'needs_review', 'resolved', { review_resolution: d.decision, resolved_by: d.actor.id, resolved_note: short(d.note, 400), resolved_at: new Date() }, 'review_resolved', `${d.decision}: ${short(d.reason, 60)}`, client);
    if (!ok) throw new ServiceError('not_open', 'this payment is not awaiting review');
    await writeAudit('qrpay.review.resolved', `payment=${id} decision=${d.decision} reason=${short(d.reason, 60)} note=${JSON.stringify(short(d.note, 300))} role=${d.actor.role}`, d.actor.id, client);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

// ─── customer views (wording is deliberately honest about funds at risk) ─────────────────────────────────────────────────
export interface CustomerPaymentView {
  id: string; state: string; message: string; reference: string;
  fiatAmount: string; fiatCurrency: string; exchangeRate: string | null;
  /** The exact USDC the wallet will be asked to pay (7 dp), fees included. */
  usdcAmount: string | null;
  destination: { beneficiary: string | null; bank: string | null; accountMasked: string | null; country: string };
  fees: { protocolFeeUsd?: string; minimumFeeUsd?: string; tenantFeeUsd?: string; note: string } | null;
  /** The payment window: counts down to the PROVIDER's expiry. Never pay when canPay is false. */
  payBy: string | null; remainingSec: number | null; canPay: boolean;
  xdrToSign: string | null; txHash: string | null; fundsAtRisk: boolean;
  /** What a client must re-check before asking a wallet to sign (the SDK validates exactly these). */
  terms: { depositAddress: string; memo: string; usdcIssuer: string; network: 'testnet'; expiresAt: string } | null;
}
const MESSAGES: Record<string, string> = {
  order_requested: 'Preparing your payment…', order_unknown: 'We are confirming your payment request. You have not been charged.', awaiting_payment: 'Review and approve the payment in your wallet.',
  submitting: 'Sending your payment…', submitted: 'Payment sent. Confirming on the network…', submit_unknown: 'We are confirming whether your payment was sent. Please do not pay again.', onchain_confirmed: 'Payment confirmed on the network. Completing the transfer…',
  verifying: 'Completing the transfer…', processing: 'Your payment is being delivered.', completed: 'Your payment was delivered.',
  failed_unpaid: 'This payment was not made. No funds left your wallet.', expired_unpaid: 'This payment expired before it was paid. No funds left your wallet.', rejected: 'This payment could not be made safely and was not started. No funds left your wallet.',
  needs_review: 'Your payment needs manual review. The funds left your wallet but the transfer did not complete. Funds sent incorrectly may not be recoverable. Please contact support and quote the reference below; we cannot promise a refund.',
  resolved: 'This payment has been reviewed by our team. Please contact support if you have questions.',
};
export function viewOf(r: PaymentRow): CustomerPaymentView {
  const c = qrpayConfig(); const now = D().now();
  const remaining = r.order_expires_at ? Math.max(0, Math.floor((r.order_expires_at.getTime() - now) / 1000)) : null;
  const awaiting = r.state === 'awaiting_payment';
  const canPay = awaiting && remaining !== null && remaining >= c.minSigningSec;
  let message = MESSAGES[r.state] ?? 'In progress';
  if (awaiting && !canPay) message = remaining === 0 ? 'This payment quote has expired. Do not pay: request a new quote.' : 'This quote is about to expire, so it can no longer be paid. Request a new quote.';
  let fees: CustomerPaymentView['fees'] = null;
  if (r.quote_fees) { try { fees = { ...JSON.parse(r.quote_fees), note: 'The USDC amount already includes these fees. Network fees are paid separately in XLM (a fraction of a cent).' }; } catch { /* ignore */ } }
  return {
    id: r.id, state: r.state, message, reference: r.id.slice(0, 8).toUpperCase(),
    fiatAmount: r.fiat_amount, fiatCurrency: r.fiat_currency, exchangeRate: r.exchange_rate, usdcAmount: r.settlement_amount,
    destination: { beneficiary: r.beneficiary, bank: r.bank_name, accountMasked: r.account_masked, country: r.country },
    fees, payBy: awaiting && r.order_expires_at ? r.order_expires_at.toISOString() : null, remainingSec: awaiting ? remaining : null, canPay,
    xdrToSign: canPay ? r.unsigned_xdr : null, txHash: r.tx_hash, fundsAtRisk: r.state === 'needs_review' && !!r.tx_hash,
    terms: awaiting && r.deposit_address && r.memo && r.settlement_amount && r.order_expires_at ? { depositAddress: r.deposit_address, memo: r.memo, usdcIssuer: c.usdcIssuer, network: 'testnet', expiresAt: r.order_expires_at.toISOString() } : null,
  };
}
export async function getForCustomer(customerId: string, id: string): Promise<CustomerPaymentView> {
  const r = await load(id); if (!r || r.customer_id !== customerId) throw new ServiceError('not_found', 'Payment not found'); return viewOf(r);
}
export async function listForCustomer(customerId: string): Promise<CustomerPaymentView[]> {
  return (await pool.query('SELECT * FROM nordstern.qr_payments WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50', [customerId])).rows.map(viewOf);
}
export const _test = { load, isTerminal };

// ─── operator monitoring (read-only helpers) ────────────────────────────────────────────────────────────────────────────────
const REDACT = ['unsigned_xdr', 'signed_xdr', 'qr_hash'];
const redactRow = (r: PaymentRow) => { const o: Record<string, unknown> = { ...r }; for (const k of REDACT) delete o[k]; return o; };
export async function adminList(o: { state?: string; limit?: number } = {}): Promise<Record<string, unknown>[]> {
  const { rows } = await pool.query(`SELECT * FROM nordstern.qr_payments WHERE ($1::text IS NULL OR state = $1) ORDER BY created_at DESC LIMIT $2`, [o.state ?? null, Math.min(o.limit ?? 100, 500)]);
  return rows.map(redactRow);
}
export async function adminDetail(id: string): Promise<{ payment: Record<string, unknown>; events: unknown[] } | null> {
  const r = await load(id); if (!r) return null;
  return { payment: redactRow(r), events: (await pool.query('SELECT at, kind, from_state, to_state, detail FROM nordstern.qr_payment_events WHERE payment_id = $1 ORDER BY id', [id])).rows };
}
export async function adminHealth(): Promise<Record<string, unknown>> {
  const counts = Object.fromEntries((await pool.query('SELECT state, count(*)::int n FROM nordstern.qr_payments GROUP BY state')).rows.map((r) => [r.state, r.n]));
  const now = new Date(D().now());
  const stuck = (await pool.query(`SELECT count(*)::int n, COALESCE(EXTRACT(EPOCH FROM ($1::timestamptz - min(updated_at))), 0)::int AS oldest FROM nordstern.qr_payments WHERE state NOT IN ('completed','failed_unpaid','expired_unpaid','rejected','resolved','needs_review') AND updated_at < $1::timestamptz - interval '10 minutes'`, [now])).rows[0];
  return { provider: D().provider.name, network: 'testnet', counts, review: counts.needs_review ?? 0, stuckOver10Min: stuck.n, oldestStuckSec: stuck.oldest, lastReconcile: lastReconcile ? { at: new Date(lastReconcile.at).toISOString(), examined: lastReconcile.examined } : null };
}
