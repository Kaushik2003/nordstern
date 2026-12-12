import { Router } from 'express';
import type { Request, Response } from 'express';
import { fetchCustomerWallets } from '../customerSession.js';
import { IS_MAINNET } from '../config.js';
import { log } from '../logger.js';
import { assertTestnetOnly, qrpayConfig, TESTNET_USDC_ISSUER } from './config.js';
import { adminDetail, adminHealth, adminList, ensurePayer, getForCustomer, listForCustomer, listReviews, reconcileOne, reconcileQrPayments, resolveReview, ServiceError, startPayment, submitSigned, viewOf, REVIEW_DECISIONS, configureQrPay, _provider } from './service.js';
import type { SandboxKycProfile } from './provider.js';
import { makeRateLimits } from './rateLimit.js';

// ─── HTTP surface for international QR payments (separate from the INR anchor flow; testnet only) ─────────────────────────────
// Customer routes live under /customer/pay (the ns_customer session guard of customerApiRouter applies); operator routes under /admin/qrpay.
// Provider credentials, HMAC signing and the provider's raw responses never cross this boundary.

export const qrpayEnabled = (): boolean => {
  if (process.env.QRPAY_ENABLED !== 'true' || IS_MAINNET) return false;
  try { assertTestnetOnly(); return true; } catch (e) { log.warn('qrpay disabled by the testnet fence', { why: (e as Error).message }); return false; }
};

/** Corridors the provider lists. `verified` = exercised end to end in the sandbox by this build; the rest are provider-documented only. */
export const CORRIDORS = [
  { country: 'VN', currency: 'VND', name: 'Vietnam', scheme: 'VietQR', verified: true },
  { country: 'PH', currency: 'PHP', name: 'Philippines', scheme: 'QR Ph', verified: false },
  { country: 'BR', currency: 'BRL', name: 'Brazil', scheme: 'PIX', verified: false },
  { country: 'AR', currency: 'ARS', name: 'Argentina', scheme: 'Transfers 3.0 QR', verified: false },
  { country: 'PE', currency: 'PEN', name: 'Peru', scheme: 'Yape / Plin', verified: false },
  { country: 'TH', currency: 'THB', name: 'Thailand', scheme: 'PromptPay', verified: false },
  { country: 'ID', currency: 'IDR', name: 'Indonesia', scheme: 'QRIS', verified: false },
  { country: 'CO', currency: 'COP', name: 'Colombia', scheme: 'Bre-B / QR', verified: false },
] as const;
const corridorOf = (c: string) => CORRIDORS.find((x) => x.country === c);

const STATUS: Record<string, number> = { not_found: 404, forbidden: 403, invalid: 400, invalid_amount: 400, qr_invalid: 400, tx_invalid: 400, rate_limited: 429, payment_unresolved: 409, invalid_state: 409, expired: 409, quote_too_short: 409, insufficient_time: 409, order_invalid: 502, provider_unavailable: 503, provider_misconfigured: 503, kyc_pending: 409, wallet_in_use: 409, wallet_not_registered: 403, payer_missing: 409, not_open: 409 };
function fail(res: Response, e: unknown): void {
  if (e instanceof ServiceError) { if (e.retryAfterSec) res.setHeader('Retry-After', String(e.retryAfterSec)); res.status(STATUS[e.code] ?? 400).json({ error: e.message, code: e.code, ...(e.retryAfterSec ? { retryAfterSec: e.retryAfterSec } : {}) }); return; }
  log.warn('qrpay route error', { err: String((e as Error)?.message ?? e).slice(0, 200) });
  res.status(500).json({ error: 'Something went wrong. Nothing was charged.', code: 'internal' });
}
const customerId = (req: Request) => (req as Request & { customerId: string }).customerId;
const gate = (_req: Request, res: Response, next: () => void) => { if (!qrpayEnabled()) { res.status(404).json({ error: 'not available' }); return; } next(); };
const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// ── customer ──
export const qrpayCustomerRouter = Router();
qrpayCustomerRouter.use(gate);
/** Per-customer and global caps on every route that can reach the provider (see rateLimit.ts). Exported so tests can install their own clock/limits. */
export const rl = { limit: makeRateLimits() };
const L = (scope: Parameters<ReturnType<typeof makeRateLimits>>[0]) => (req: Request, res: Response, next: () => void) => rl.limit(scope)(req, res, next);

qrpayCustomerRouter.get('/config', (_req, res) => {
  const c = qrpayConfig(); res.json({ enabled: true, network: 'testnet', usdcIssuer: TESTNET_USDC_ISSUER, minSigningSec: c.minSigningSec, corridors: CORRIDORS, kycMode: 'sandbox_direct', walletKinds: ['classic'] });
});

/** The wallet used to pay must be one of THIS customer's proven classic wallets. */
async function ownWallet(req: Request, address: string): Promise<void> {
  if (!/^G[A-Z2-7]{55}$/.test(address)) throw new ServiceError('invalid', 'International payments need a classic Stellar wallet (G…)');
  const mine = await fetchCustomerWallets(customerId(req));
  if (!mine.includes(address)) throw new ServiceError('wallet_not_registered', 'Link and verify this wallet in your profile first');
}

qrpayCustomerRouter.post('/profile', L('submit'), async (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>; const address = str(b.address, 60); await ownWallet(req, address);
    let kycProfile: SandboxKycProfile | undefined;
    if (b.kyc && typeof b.kyc === 'object') {                                           // sandbox direct KYC: the data goes to the provider and is NEVER stored or logged here
      const k = b.kyc as Record<string, unknown>;
      kycProfile = { email: str(k.email, 120), firstName: str(k.firstName, 60), lastName: str(k.lastName, 60), dateOfBirth: str(k.dateOfBirth, 10), nationality: str(k.nationality, 2).toUpperCase(),
        type: (['PASSPORT', 'ID_CARD', 'DRIVERS_LICENSE', 'RESIDENCE_PERMIT'].includes(str(k.type, 20)) ? str(k.type, 20) : 'PASSPORT') as SandboxKycProfile['type'], nationalId: str(k.nationalId, 40), expiryDate: str(k.expiryDate, 10),
        addressLine1: str(k.addressLine1, 120), city: str(k.city, 60), countryOfResidence: str(k.countryOfResidence, 2).toUpperCase(), occupation: str(k.occupation, 8) || 'OCC1' };
      for (const [f, v] of Object.entries(kycProfile)) if (!v) throw new ServiceError('invalid', `Missing field: ${f}`);
    }
    const p = await ensurePayer({ customerId: customerId(req), address, ...(kycProfile ? { kycProfile } : {}) });
    res.json({ registered: true, kycStatus: p.kycStatus, address });
  } catch (e) { fail(res, e); }
});

qrpayCustomerRouter.get('/profile', L('read'), async (req, res) => {
  try {
    const { pool } = await import('../db.js'); const r = (await pool.query('SELECT wallet_address, kyc_status FROM nordstern.qr_payers WHERE customer_id = $1', [customerId(req)])).rows[0];
    res.json(r ? { registered: true, address: r.wallet_address, kycStatus: r.kyc_status } : { registered: false });
  } catch (e) { fail(res, e); }
});

qrpayCustomerRouter.post('/parse', L('parse'), async (req, res) => {
  try {
    const qr = str((req.body ?? {}).qr, 4000); const country = str((req.body ?? {}).country, 2).toUpperCase() || undefined;
    if (!qr) throw new ServiceError('invalid', 'Scan or paste a payment QR code'); if (country && !corridorOf(country)) throw new ServiceError('invalid', 'That country is not supported');
    const info = await _provider().parseQr(qr, country ? { country } : {});
    if (!info.isValid) throw new ServiceError('qr_invalid', 'This QR code is not valid'); const cor = corridorOf(info.country);
    if (!cor) throw new ServiceError('invalid', `Payments to ${info.country} are not supported`);
    res.json({ country: info.country, currency: cor.currency, scheme: cor.scheme, beneficiary: info.beneficiaryName ?? null, bank: info.bankName ?? null, accountMasked: info.accountMasked ?? null, fixedAmount: info.amount ?? null, verifiedCorridor: cor.verified });
  } catch (e) { fail(res, e instanceof Error && !(e instanceof ServiceError) ? new ServiceError('provider_unavailable', 'The payment provider is unavailable') : e); }
});

qrpayCustomerRouter.post('/payments', L('create'), async (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>; const payerAddress = str(b.payerAddress, 60); await ownWallet(req, payerAddress);
    const country = str(b.country, 2).toUpperCase(); if (!corridorOf(country)) throw new ServiceError('invalid', 'That country is not supported');
    const fiatAmount = Number(b.fiatAmount); if (!Number.isFinite(fiatAmount) || fiatAmount <= 0 || fiatAmount > 1e9) throw new ServiceError('invalid_amount', 'Enter a valid amount');
    const row = await startPayment({ customerId: customerId(req), payerAddress, qr: str(b.qr, 4000), fiatAmount, country });
    res.status(row.state === 'awaiting_payment' ? 201 : 200).json(viewOf(row));
  } catch (e) { fail(res, e); }
});
qrpayCustomerRouter.get('/payments', L('read'), async (req, res) => { try { res.json({ payments: await listForCustomer(customerId(req)) }); } catch (e) { fail(res, e); } });
qrpayCustomerRouter.get('/payments/:id', L('read'), async (req, res) => { try { res.json(await getForCustomer(customerId(req), String(req.params.id))); } catch (e) { fail(res, e); } });
qrpayCustomerRouter.post('/payments/:id/submit', L('submit'), async (req, res) => {
  try { const signedXdr = str((req.body ?? {}).signedXdr, 20000); if (!signedXdr) throw new ServiceError('invalid', 'No signed transaction'); res.json(viewOf(await submitSigned(customerId(req), String(req.params.id), signedXdr))); }
  catch (e) { fail(res, e); }
});
/** "Refresh": advance this one payment now (safe next to the background worker). Polling clients call this; webhooks are never needed. */
qrpayCustomerRouter.post('/payments/:id/refresh', L('refresh'), async (req, res) => {
  try { await getForCustomer(customerId(req), String(req.params.id)); await reconcileOne(customerId(req), String(req.params.id)); res.json(await getForCustomer(customerId(req), String(req.params.id))); }
  catch (e) { fail(res, e); }
});

// ── operator ──
export const qrpayAdminRouter = Router();
qrpayAdminRouter.use(gate);
const actorOf = (req: Request) => { const op = (req as Request & { operator?: { sub?: string; role?: string } }).operator; return { id: op?.sub ?? 'unknown', role: op?.role ?? (IS_MAINNET ? 'none' : 'owner') }; };
qrpayAdminRouter.get('/health', async (_req, res) => { try { res.json({ ...(await adminHealth()), enabled: true }); } catch (e) { fail(res, e); } });
qrpayAdminRouter.get('/payments', async (req, res) => { try { res.json({ payments: await adminList({ state: str(req.query.state, 30) || undefined, limit: Number(req.query.limit) || 100 }) }); } catch (e) { fail(res, e); } });
qrpayAdminRouter.get('/payments/:id', async (req, res) => { try { const d = await adminDetail(String(req.params.id)); if (!d) throw new ServiceError('not_found', 'Payment not found'); res.json(d); } catch (e) { fail(res, e); } });
qrpayAdminRouter.get('/reviews', async (_req, res) => { try { res.json({ reviews: (await listReviews()).map((r) => ({ id: r.id, reference: r.id.slice(0, 8).toUpperCase(), reason: r.review_reason, state: r.state, customerId: r.customer_id, fiatAmount: r.fiat_amount, fiatCurrency: r.fiat_currency, usdcAmount: r.settlement_amount, txHash: r.tx_hash, providerOrderId: r.provider_order_id, lastError: r.last_error, since: r.updated_at })), decisions: REVIEW_DECISIONS }); } catch (e) { fail(res, e); } });
qrpayAdminRouter.post('/payments/:id/resolve', async (req, res) => {
  try { const b = (req.body ?? {}) as Record<string, unknown>; await resolveReview(String(req.params.id), { actor: actorOf(req), decision: str(b.decision, 40) as never, reason: str(b.reason, 60), note: str(b.note, 400) }); res.json({ ok: true }); }
  catch (e) { fail(res, e); }
});
qrpayAdminRouter.post('/reconcile', async (_req, res) => { try { res.json(await reconcileQrPayments()); } catch (e) { fail(res, e); } });

let workerTimer: NodeJS.Timeout | undefined; let busy = false;
/** Background reconciliation (every 5 s). Safe with several instances (leases). Webhooks are never required. */
export function startQrPayWorker(): void {
  if (!qrpayEnabled() || workerTimer) return;
  workerTimer = setInterval(async () => { if (busy) return; busy = true; try { await reconcileQrPayments(); } catch (e) { log.warn('qrpay worker', { err: String((e as Error).message).slice(0, 160) }); } finally { busy = false; } }, 5000);
  workerTimer.unref?.(); log.info('qrpay worker started', { network: 'testnet' });
}
export { configureQrPay };
