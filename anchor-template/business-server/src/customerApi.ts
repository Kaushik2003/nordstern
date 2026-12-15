import { Router } from 'express';
import type { Request, Response } from 'express';
import { listTransactions, fetchTransaction, patchTransaction } from './platform.js';
import { pool } from './db.js';
import { kyc, rate } from './adapters/index.js';
import { ASSET_CODE, IS_MAINNET, PROVIDERS, RELAYER_GATEWAY_URL, RELAYER_TICKET_SECRET, TREASURY_PUBLIC, WITHDRAWAL_QUOTE_WINDOW_SEC } from './config.js';
import { signRelayerTicket } from './relayerTicket.js';
import { confirmWithdrawal } from './withdrawalConfirm.js';
import { getQuote as getWithdrawalQuote, isExpired, type WithdrawalQuote } from './withdrawalQuotes.js';
import { inrFor } from './pricing.js';
import { requireCustomerSession, fetchCustomerWallets } from './customerSession.js';
import { propagateKycToPlatform } from './kycPropagate.js';
import { qrpayCustomerRouter } from './qrpay/routes.js';

// ─── Customer-facing API (ns_customer session) ──────────────────────────────────
// Tenant-isolated to THIS anchor. History is scoped to the authenticated customer's
// linked wallets — never another customer's transactions. Financial data stays
// authoritative in this anchor (Platform API); we only read + relabel it. No new store.

export const customerApiRouter = Router();
customerApiRouter.use('/customer', requireCustomerSession);
// International QR payments: a separate capability (404 unless QRPAY_ENABLED=true, testnet only).
customerApiRouter.use('/customer/pay', qrpayCustomerRouter);

// SEP-24 status → friendly customer phase. Only real statuses.
function phase(status: string): string {
  const s = status.toLowerCase();
  if (s === 'completed') return 'completed';
  if (s === 'refunded') return 'refunded';
  // SEP-24 terminal failures: without these a refused transfer would show a spinner forever.
  if (['error', 'expired', 'no_market', 'too_small', 'too_large'].includes(s)) return 'failed';
  // A compliance review: the customer should know it is paused on purpose, not stuck.
  if (s === 'on_hold') return 'on_hold';
  if (s === 'pending_stellar') return 'completing';
  if (s === 'pending_anchor' || s === 'pending_external') return 'processing';
  if (s.startsWith('pending_user') || s === 'incomplete') return 'awaiting_payment';
  return 'processing';
}

const amt = (a: any): string | null => (a && a.amount != null ? String(a.amount) : null);

// Every Stellar account a transaction could belong to.
function txAccounts(tx: Record<string, any>): string[] {
  // AP 5.x renamed sep10_account to web_auth_account (it holds the C... account for SEP-45 sessions): accept both.
  return [tx.sep10_account, tx.web_auth_account, tx.customers?.sender?.account, tx.destination_account].filter(Boolean);
}

function toCustomerTx(tx: Record<string, any>) {
  const kind = tx.kind === 'withdrawal' ? 'sell' : 'buy';
  // The AP legs are opposite per direction:
  //   deposit (buy):    amount_in = INR,   amount_out = asset delivered
  //   withdrawal (sell): amount_in = asset, amount_out = INR paid out
  // Map to the customer's INR vs asset amounts accordingly, so a sell receipt shows the
  // real INR credited (not the asset count with a ₹ sign).
  const asset = kind === 'sell'
    ? (amt(tx.amount_in) ?? amt(tx.amount_expected))
    : (amt(tx.amount_out) ?? amt(tx.amount_expected));
  const inr = kind === 'sell' ? amt(tx.amount_out) : amt(tx.amount_in);
  return {
    id: tx.id,
    kind,
    phase: phase(String(tx.status ?? '')),
    assetAmount: asset,
    fee: tx.amount_fee?.asset && amt(tx.amount_fee) != null
      ? `${amt(tx.amount_fee)} ${String(tx.amount_fee.asset).split(':')[1] ?? tx.amount_fee.asset}`
      : null,
    inrAmount: inr,
    reference: String(tx.id ?? '').slice(0, 8).toUpperCase() || null,
    createdAt: tx.started_at ?? null,
    completedAt: tx.completed_at ?? null,
    assetCode: ASSET_CODE,
    // Technical (UI shows only under "Advanced"):
    rawStatus: String(tx.status ?? ''),
    stellarId: tx.stellar_transactions?.[0]?.id ?? null,
    destination: tx.destination_account ?? null,
  };
}

function customerId(req: Request): string {
  return (req as Request & { customerId?: string }).customerId!;
}

// GET /customer/transactions — this customer's history on THIS anchor.
customerApiRouter.get('/customer/transactions', async (req, res) => {
  try {
    const addresses = new Set(await fetchCustomerWallets(customerId(req)));
    if (addresses.size === 0) { res.json({ transactions: [] }); return; }
    const records = await listTransactions({ sep: '24', order: 'desc' });
    const mine = records
      .filter((tx) => txAccounts(tx).some((a) => addresses.has(a)))
      .map(toCustomerTx)
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
    res.json({ transactions: mine });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET /customer/transactions/:id — one, only if it belongs to this customer.
customerApiRouter.get('/customer/transactions/:id', async (req, res) => {
  try {
    const addresses = new Set(await fetchCustomerWallets(customerId(req)));
    const tx = await fetchTransaction(req.params.id as string).catch(() => null);
    if (!tx || !txAccounts(tx).some((a) => addresses.has(a))) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const out = toCustomerTx(tx);
    // For a sell, surface the actual payout reference (bank UTR / PSP id) so the receipt
    // shows where the money went — not just the internal transaction id.
    if (out.kind === 'sell') {
      const { rows } = await pool.query(
        `SELECT reference FROM nordstern.withdrawal_payouts WHERE transaction_id = $1`,
        [tx.id],
      );
      (out as Record<string, unknown>).payoutReference = rows[0]?.reference ?? null;
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET /customer/relayer-ticket — authenticated customers only. Returns the (ticketed) relayer URL the passkey wallet uses to
// have its deployment sponsored. TESTNET ONLY: smart-wallet sponsorship is not offered on mainnet.
customerApiRouter.get('/customer/relayer-ticket', (req, res) => {
  if (IS_MAINNET || !RELAYER_GATEWAY_URL || !RELAYER_TICKET_SECRET) { res.status(404).json({ error: 'not available' }); return; }
  const { ticket, expiresAt } = signRelayerTicket(RELAYER_TICKET_SECRET, customerId(req));
  res.json({ relayerUrl: `${RELAYER_GATEWAY_URL.replace(/\/$/, '')}/relay/${ticket}`, expiresAt });
});

// ── Native withdrawal: INDICATIVE first, EXPLICIT confirmation to lock ─────────────────────────────────
// Opening/reading this never locks a rate and never reveals where to send. GET returns an indicative quote (or, if the
// customer already confirmed and the quote is live, the locked terms + payment instructions). The rate is locked ONLY by
// POST /customer/withdraw/:id/confirm — the app calls it from an explicit "Confirm and lock rate" button.
async function ownedWithdrawal(req: Request, res: Response): Promise<{ id: string; tx: Record<string, any> } | null> {
  const id = req.params.id as string;
  const addresses = new Set(await fetchCustomerWallets(customerId(req)));
  const tx = await fetchTransaction(id).catch(() => null);
  if (!tx || tx.kind !== 'withdrawal' || !txAccounts(tx).some((a) => addresses.has(a))) { res.status(404).json({ error: 'not found' }); return null; }
  return { id, tx };
}
const quoteView = (q: WithdrawalQuote) => ({ amountUsdc: q.amountUsdc, inrPerUsdc: q.inrPerUsdc, feeInr: q.feeInr, amountInr: q.amountInr, lockedAt: q.lockedAt, expiresAt: q.expiresAt });

customerApiRouter.get('/customer/withdraw/:id', async (req, res) => {
  try {
    const own = await ownedWithdrawal(req, res); if (!own) return;
    const q = await getWithdrawalQuote(own.id);
    if (q) {
      if (isExpired(q)) { res.status(410).json({ error: 'quote_expired', message: 'The quote expired. Do not send funds; start a new withdrawal.', quote: quoteView(q) }); return; }
      res.json({ locked: true, treasury: TREASURY_PUBLIC, memo: q.memo, assetCode: ASSET_CODE, quote: quoteView(q) });   // already confirmed
      return;
    }
    const amount = own.tx.amount_expected?.amount;
    let indicative: { inrPerUsdc: string; amountInr: string } | null = null;
    try { const r = await rate.quote(); const inr = amount ? inrFor(String(amount), r.inrPerUsdc) : null; if (inr) indicative = { inrPerUsdc: r.inrPerUsdc, amountInr: inr }; } catch { /* unavailable */ }
    res.json({ locked: false, assetCode: ASSET_CODE, amountUsdc: amount ?? null, indicative, windowSeconds: WITHDRAWAL_QUOTE_WINDOW_SEC });   // NO treasury / memo until confirmed
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

customerApiRouter.post('/customer/withdraw/:id/confirm', async (req, res) => {
  try {
    const own = await ownedWithdrawal(req, res); if (!own) return;
    if ((req.body ?? {}).confirm !== true) { res.status(400).json({ error: 'explicit confirmation required: send { "confirm": true }' }); return; }
    const apAmount = own.tx.amount_expected?.amount;
    if (!apAmount || Number(apAmount) <= 0) { res.status(400).json({ error: 'no amount set for this withdrawal' }); return; }
    const r = await confirmWithdrawal(own.id, String(apAmount));
    if (r.kind === 'unavailable') { res.status(503).json({ error: 'pricing_unavailable', message: 'Pricing is temporarily unavailable. Nothing was locked.' }); return; }
    if (r.kind === 'blocked') { res.status(503).json({ error: 'price_check_pause', message: 'Withdrawals are paused for a price check. Nothing was locked.' }); return; }
    if (r.kind === 'expired') { res.status(410).json({ error: 'quote_expired', message: 'The quote expired. Do not send funds; start a new withdrawal.', quote: quoteView(r.quote) }); return; }
    res.json({ locked: true, treasury: TREASURY_PUBLIC, memo: r.quote.memo, assetCode: ASSET_CODE, quote: quoteView(r.quote) });
  } catch (err) {
    res.status(502).json({ error: 'could_not_lock', message: (err as Error).message });
  }
});

// POST /customer/kyc/start — begin DIDIT verification tied to the CUSTOMER identity.
// vendor_data = customerId so the webhook decision propagates to the central profile.
// The client never sets its own status; this only starts a hosted session.
customerApiRouter.post('/customer/kyc/start', async (req, res) => {
  try {
    const id = customerId(req);
    // Optional same-origin return URL the client passes so DIDIT sends the user back
    // to the app; validated to an http(s) URL to avoid open redirects.
    const raw = String((req.body ?? {}).returnUrl ?? '');
    const returnUrl = /^https?:\/\//.test(raw) ? raw : undefined;
    if (PROVIDERS.kyc === 'mock') {
      await propagateKycToPlatform({ vendor_data: id, status: 'Approved' });
      res.json({ url: returnUrl ?? '/', status: 'ACCEPTED' });
      return;
    }
    const session = await kyc.startSession(id, undefined, returnUrl);
    res.json({ url: session.url, status: session.status });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const friendly = /credits|top ?up/i.test(msg)
      ? 'Verification is temporarily unavailable. Please try again later.'
      : 'Could not start verification. Please try again.';
    res.status(502).json({ error: friendly });
  }
});
