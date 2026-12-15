import { Router, type Response } from 'express';
import { ASSET_CODE } from './config.js';
import { fetchTransaction, patchTransaction } from './platform.js';
import { assetContractReady, generateMemo, hasUsdcTrustline, isContractAccount } from './stellar.js';
import { executeRelease } from './releases.js';
import { rate, deposit } from './adapters/index.js';
import { kyc } from './adapters/index.js';
import { verifyCheckout } from './adapters/deposit/razorpay.js';
import { pool } from './db.js';
import { auditOf, inrFor, priceNewOrder } from './pricing.js';
import { log } from './logger.js';
import { getQuote, isExpired, type WithdrawalQuote } from './withdrawalQuotes.js';
import { confirmWithdrawal } from './withdrawalConfirm.js';
import { WITHDRAWAL_QUOTE_WINDOW_SEC } from './config.js';
import * as html from './hostedPages.js';

// ─── SEP-24 interactive ────────────────────────────────────────────────────────
// The Anchor Platform opens this URL in the wallet's webview.
//   Deposit  (on-ramp):  show INR-to-pay (FX) + fiat-in instructions → confirm →
//                        reserve-check → transfer real USDC treasury→user → complete.
//   Withdraw (off-ramp): show treasury address + memo → confirm → status
//                        pending_user_transfer_start (Observer detection = Phase C).
//
// Money-affecting values (amount, destination) are read server-side from the
// Platform API, never trusted from the client form.

export const sep24Router = Router();

// ── KYC identity (the DIDIT vendor id) ──────────────────────────────────────────
// The stable per-user identity we key KYC on is the SEP-10 authenticated account.
// In this AP version that surfaces as `creator.account` (verified against a live
// transaction — there is no `sep10_account` field), with sensible fallbacks.
function resolveAccount(tx: Record<string, any>): string {
  return tx.creator?.account
    ?? tx.customers?.sender?.account
    ?? tx.destination_account
    ?? '';
}

// ── Amount entry: shown when the wallet didn't pass `amount` up front ────────────
// SEP-24 allows the initial request to omit `amount`; the anchor is expected to
// collect it in the interactive flow instead. Money-affecting, so the value is
// written to OUR OWN store (POST /interactive/amount) and re-read server-side on
// every subsequent step — never taken from a client form directly. It cannot be
// PATCHed onto the Platform transaction: this AP version's PATCH /transactions
// endpoint only updates amountIn/amountOut, not amount_expected.
async function getStoredAmount(transactionId: string): Promise<string | null> {
  const { rows } = await pool.query(
    'SELECT amount FROM nordstern.interactive_amounts WHERE transaction_id = $1',
    [transactionId],
  );
  return rows[0]?.amount ?? null;
}

async function setStoredAmount(transactionId: string, amount: string): Promise<void> {
  await pool.query(
    `INSERT INTO nordstern.interactive_amounts (transaction_id, amount) VALUES ($1, $2)
     ON CONFLICT (transaction_id) DO UPDATE SET amount = EXCLUDED.amount`,
    [transactionId, amount],
  );
}

// ── Deposit release: shared money-mover for the webview return AND the webhook ────
// Idempotent. Verifies KYC + trustline + reserve, then transfers USDC treasury→user
// and completes the Platform transaction. For a verified-collection provider
// (Razorpay) it is guarded by an ATOMIC paid→releasing claim, so the user returning
// and the webhook firing can never both send. INR comes from the LOCKED order, never
// recomputed — so the recorded amount_in equals what was actually charged.
export type ReleaseOutcome =
  | { kind: 'released'; hash: string; usdcAmount: string; inrAmount: string; inrPerUsdc: string; rateSource: string }
  | { kind: 'already' }
  | { kind: 'not_ready'; message: string };

export async function releaseDeposit(transactionId: string): Promise<ReleaseOutcome> {
  const tx = await fetchTransaction(transactionId);

  // KYC is a money-affecting precondition — enforce server-side on every path.
  const account = resolveAccount(tx);
  if ((await kyc.getStatus(account).catch(() => 'NEEDS_INFO')) !== 'ACCEPTED') {
    throw new Error('identity verification required');
  }

  if (tx.status === 'completed') return { kind: 'already' };

  // mock/upi have no atomic claim — keep the coarse resend guard on Platform status.
  if (!deposit.claimForRelease && (tx.status === 'pending_anchor' || tx.status === 'error')) {
    throw new Error(
      `transaction is in state '${tx.status}' — a prior attempt may have released USDC. ` +
      `Refusing to auto-resend; manual reconciliation required.`,
    );
  }

  const destination = tx.destination_account;
  if (!destination) throw new Error('no destination_account on transaction');

  // Amount is read server-side (Platform expected amount or our stored value). For a
  // verified-collection provider this is only a fallback — the authoritative amount
  // comes from the locked order once we claim below.
  const apAmount = tx.amount_expected?.amount;
  const rawAmount = (apAmount && Number(apAmount) > 0) ? apAmount : await getStoredAmount(transactionId);
  if (!rawAmount || Number(rawAmount) <= 0) throw new Error('no amount set for this transaction');

  // Trustline is amount-independent, so check it BEFORE we claim — a user-fixable
  // failure (no trustline) then doesn't consume the one-shot payment claim.
  if (isContractAccount(destination) && !(await assetContractReady())) {
    throw new Error(`destination ${destination} is a smart wallet but the ${ASSET_CODE} asset contract is not deployed — cannot deliver`);
  }
  if (!(await hasUsdcTrustline(destination))) {
    throw new Error(`destination ${destination} has no ${ASSET_CODE} trustline — add it in your wallet, then retry`);
  }

  // Payment gate + double-send guard. For Razorpay BOTH amounts come from the LOCKED
  // order (never re-derived), so we settle and record exactly what was charged even
  // if the stored amount was changed after payment.
  let usdcAmount = rawAmount;
  let inrAmount: string, inrPerUsdc: string, rateSource: string;
  if (deposit.claimForRelease) {
    const claim = await deposit.claimForRelease(transactionId);   // atomic paid → releasing
    if (!claim) return { kind: 'not_ready', message: 'Payment not yet confirmed, or this deposit is already being processed.' };
    usdcAmount = claim.amountUsdc; inrAmount = claim.inrAmount; inrPerUsdc = claim.inrPerUsdc; rateSource = claim.rateSource;
  } else {
    const q = await rate.quote();
    inrPerUsdc = String(q.inrPerUsdc); rateSource = q.source;
    inrAmount = (Number(usdcAmount) * Number(q.inrPerUsdc)).toFixed(2);
  }

  // Hand the money-move to the durable, idempotent outbox. It writes intent BEFORE
  // submitting to Stellar (crash-recoverable), attaches the deterministic memo so a
  // landed transfer can be found on-chain, and atomically single-locks the release —
  // the webview-return and webhook paths can never both send.
  const memo = generateMemo(transactionId);
  try {
    const outcome = await executeRelease({
      transactionId, destination, usdcAmount, inrAmount, inrPerUsdc, rateSource, memo,
    });
    if (outcome.kind === 'in_flight') {
      return { kind: 'not_ready', message: 'This deposit is already being processed — it will complete shortly.' };
    }
    // released | already → keep the provider's own bookkeeping (Razorpay) in sync.
    if (deposit.markReleased) await deposit.markReleased(transactionId, outcome.hash);
    if (outcome.kind === 'already') return { kind: 'already' };
    return { kind: 'released', hash: outcome.hash, usdcAmount, inrAmount, inrPerUsdc, rateSource };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (deposit.markReleaseFailed) await deposit.markReleaseFailed(transactionId, msg);
    await patchTransaction(transactionId, { status: 'error', message: msg }).catch(() => {});
    throw err;
  }
}

// ── POST amount: persist the user-entered amount to our own store ───────────────
sep24Router.post('/interactive/amount', async (req, res) => {
  const { transaction_id, amount } = req.body as Record<string, string>;
  if (!transaction_id) { res.status(400).send('Missing transaction_id'); return; }
  const n = Number(amount);
  if (!amount || !Number.isFinite(n) || n <= 0) {
    res.status(400).type('html').send(html.amountNeededPage(transaction_id));
    return;
  }
  try {
    // Stellar amounts allow at most 7 digits after the decimal; 2 matches the
    // precision already shown/used elsewhere in this flow.
    await setStoredAmount(transaction_id, n.toFixed(2));
  } catch (err) {
    log.error('could not store amount', { transactionId: transaction_id, error: err instanceof Error ? err.message : String(err) });
    res.status(500).type('html').send(html.failurePage(transaction_id));
    return;
  }
  res.redirect(`/sep24/interactive?transaction_id=${encodeURIComponent(transaction_id)}`);
});

const lockedPage = (id: string, q: WithdrawalQuote) => html.lockedPage(id, q, isExpired(q));

/** Log the cause; tell the customer only what they can act on. */
function platformError(res: Response, transactionId: string, err: unknown) {
  log.error('platform API error', { transactionId, error: err instanceof Error ? err.message : String(err) });
  res.status(500).type('html').send(html.failurePage(transactionId));
}

// ── GET interactive: render the deposit / withdraw screen ───────────────────────
sep24Router.get('/interactive', async (req, res) => {
  const { transaction_id } = req.query as Record<string, string>;
  if (!transaction_id) { res.status(400).send('<h3>Missing transaction_id</h3>'); return; }

  let tx: Record<string, any>;
  try { tx = await fetchTransaction(transaction_id); }
  catch (err) { platformError(res, transaction_id, err); return; }

  const kind = tx.kind ?? 'deposit';

  // ── Strategy config checks ──────────────────────────────────────────────────
  const strategy = await pool.query('SELECT config FROM nordstern.strategy_config ORDER BY version DESC LIMIT 1').then(r => r.rows[0]?.config ?? null);
  if (strategy && (strategy.emergencyStop || strategy.maintenanceMode)) {
    res.type('html').send(html.pausedPage());
    return;
  }

  // ── KYC gate ──────────────────────────────────────────────────────────────
  // No money screen until identity is verified. A returning, still-valid account
  // is ACCEPTED and skips straight through; anyone else gets the DIDIT flow.
  // Fail CLOSED: if the status can't be read, show the gate (never the money screen).
  const account = resolveAccount(tx);
  const kycStatus = await kyc.getStatus(account).catch(() => 'NEEDS_INFO');
  if (kycStatus !== 'ACCEPTED') {
    res.type('html').send(html.identityPage(transaction_id, kind));
    return;
  }

  // The AP can report amount_expected as '0' (not null) when the wallet omitted
  // it — so route both empty AND '0'/non-positive to our stored fallback, not just
  // null. (`??` would keep a literal '0' and loop the user back to the form forever.)
  const apAmount = tx.amount_expected?.amount;
  const rawAmount = (apAmount && Number(apAmount) > 0) ? apAmount : await getStoredAmount(transaction_id);
  if (!rawAmount || Number(rawAmount) <= 0) {
    res.type('html').send(html.amountPage(transaction_id, kind, strategy ? { min: strategy.minDeposit, max: strategy.maxDeposit } : null));
    return;
  }
  const usdcAmount = rawAmount;
  if (strategy) {
    const amt = Number(usdcAmount);
    if (amt < strategy.minDeposit || amt > strategy.maxDeposit) {
      res.type('html').send(html.limitPage(transaction_id, Number(usdcAmount), strategy.minDeposit, strategy.maxDeposit));
      return;
    }
  }
  const memo = generateMemo(transaction_id);

  if (kind === 'withdrawal') {
    // A confirmed withdrawal ALWAYS shows its locked terms (never a fresh price), whatever the feed/oracle is doing.
    const locked = await getQuote(transaction_id);
    if (locked) { res.type('html').send(lockedPage(transaction_id, locked)); return; }
    // Not confirmed yet: an INDICATIVE price only. Nothing is locked and no payment instructions are shown.
    let indicative: { rate: string; inr: string; source: string } | null = null;
    try {
      const q = await rate.quote();
      const inr = inrFor(usdcAmount, q.inrPerUsdc);
      if (inr) indicative = { rate: q.inrPerUsdc, inr, source: q.source };
    } catch { /* unavailable: no confirm button below */ }
    if (!indicative) {
      res.status(503).type('html').send(html.pricingPage());
      return;
    }
    res.type('html').send(html.estimatePage(transaction_id, usdcAmount, indicative, Math.round(WITHDRAWAL_QUOTE_WINDOW_SEC / 60)));
    return;
  }

  // Deposit. A price is needed ONLY to mint a NEW order: an existing locked order is reused verbatim and must
  // never depend on the rate feed or the price guard (so an outage can't touch a payment already in progress).
  const unavailable = (headline: string, detail: string) => {
    res.status(503).type('html').send(html.pricingPage(`${detail} Nothing has been charged.`, headline));
  };

  // ── Razorpay collection (real, verified) ───────────────────────────────────
  // Fail fast on a missing trustline BEFORE we let the user pay (so nobody is
  // charged for USDC we can't deliver), create/reuse the locked order, then render
  // Checkout. USDC is released only after POST /razorpay/verify or the webhook.
  if (deposit.createOrder) {
    const destination = tx.destination_account;
    if (!destination) { res.status(400).send('<h3>no destination_account on transaction</h3>'); return; }
    if (isContractAccount(destination) && !(await assetContractReady())) {
      // Refuse BEFORE any fiat is collected: a smart wallet can only receive this asset through its Stellar Asset Contract.
      log.warn('deposit to a contract account refused: asset contract not deployed', { transactionId: transaction_id, asset: ASSET_CODE });
      res.status(503).type('html').send(html.messagePage({
        title: `Smart wallets cannot receive ${ASSET_CODE} yet`,
        body: 'Nothing has been charged. Use a regular Stellar wallet, or try again later.',
      }));
      return;
    }
    if (!(await hasUsdcTrustline(destination))) {
      res.type('html').send(html.trustlinePage(destination));
      return;
    }
    let pricing: { inrAmount?: string; inrPerUsdc?: string; rateSource?: string; audit?: ReturnType<typeof auditOf> } = {};
    if (!deposit.wouldMintOrder || await deposit.wouldMintOrder({ transactionId: transaction_id, usdcAmount })) {
      const priced = await priceNewOrder(usdcAmount);
      if (priced.kind === 'unavailable') {
        log.warn('deposit order not created: pricing unavailable', { transactionId: transaction_id, reason: priced.message });
        unavailable('Pricing is temporarily unavailable', 'Try again in a few minutes.');
        return;
      }
      if (priced.kind === 'blocked') {
        const v = priced.assessment.verdict;
        log.warn('deposit order refused by price guard (enforce mode)', { transactionId: transaction_id, deviationBps: v.deviationBps, depegBps: v.depegBps, reasons: v.reasons.map((r) => r.code) });
        unavailable('Deposits are paused for a price check', 'The exchange rate did not match an independent source. Try again later.');
        return;
      }
      pricing = { inrAmount: priced.inrAmount, inrPerUsdc: priced.inrPerUsdc, rateSource: priced.rateSource, audit: auditOf(priced.assessment) };
    }
    let order;
    try {
      order = await deposit.createOrder({
        transactionId: transaction_id, usdcAmount,
        ...pricing,
        account, destination,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[razorpay/order] error:', msg);
      res.status(502).type('html').send(html.messagePage({ title: 'We could not start the payment', body: 'Nothing has been charged. Try again in a few minutes.', reference: transaction_id }));
      return;
    }
    res.type('html').send(html.checkoutPage(transaction_id, { ...order, usdcAmount }));
    return;
  }

  // ── mock / upi fiat-in instructions (sandbox, unverified; no locked order, so no price guard) ──────────────────
  let q;
  try { q = await rate.quote(); } catch (err) {
    log.warn('sandbox deposit page: pricing unavailable', { transactionId: transaction_id, reason: (err as Error).message });
    unavailable('Pricing is temporarily unavailable', 'Try again in a few minutes.');
    return;
  }
  const inrAmount = inrFor(usdcAmount, q.inrPerUsdc);
  if (inrAmount === null) { res.status(400).send('<h3>invalid amount</h3>'); return; }
  const instr = await deposit.instructions({ transactionId: transaction_id, inrAmount, usdcAmount, memo });

  res.type('html').send(html.sandboxPayPage(transaction_id, { usdcAmount, inrAmount, inrPerUsdc: q.inrPerUsdc, rateSource: q.source }, instr));
});

// ── POST withdraw/confirm: the customer's explicit confirmation — lock the rate, THEN show payment details ──
sep24Router.post('/interactive/withdraw/confirm', async (req, res) => {
  const { transaction_id } = req.body as Record<string, string>;
  if (!transaction_id) { res.status(400).send('Missing transaction_id'); return; }
  let tx: Record<string, any>;
  try { tx = await fetchTransaction(transaction_id); }
  catch (err) { platformError(res, transaction_id, err); return; }
  if ((tx.kind ?? 'deposit') !== 'withdrawal') { res.status(400).send('<h3>Not a withdrawal</h3>'); return; }

  // Same server-side gates as the money screen (never trust that the client came through GET).
  const strategy = await pool.query('SELECT config FROM nordstern.strategy_config ORDER BY version DESC LIMIT 1').then(r => r.rows[0]?.config ?? null);
  if (strategy && (strategy.emergencyStop || strategy.maintenanceMode)) {
    res.status(503).type('html').send(html.pausedPage());
    return;
  }
  if ((await kyc.getStatus(resolveAccount(tx)).catch(() => 'NEEDS_INFO')) !== 'ACCEPTED') {
    res.status(403).type('html').send(html.verifyFirstPage(transaction_id));
    return;
  }
  const apAmount = tx.amount_expected?.amount;
  const usdcAmount = (apAmount && Number(apAmount) > 0) ? apAmount : await getStoredAmount(transaction_id);
  if (!usdcAmount || Number(usdcAmount) <= 0) { res.status(400).type('html').send(html.amountNeededPage(transaction_id)); return; }
  if (strategy && (Number(usdcAmount) < strategy.minDeposit || Number(usdcAmount) > strategy.maxDeposit)) {
    res.status(400).type('html').send(html.limitPage(transaction_id, Number(usdcAmount), strategy.minDeposit, strategy.maxDeposit));
    return;
  }

  try {
    const r = await confirmWithdrawal(transaction_id, usdcAmount);
    if (r.kind === 'unavailable') {
      log.warn('withdrawal not locked: pricing unavailable', { transactionId: transaction_id, reason: r.message });
      res.status(503).type('html').send(html.pricingPage());
      return;
    }
    if (r.kind === 'blocked') {
      log.warn('withdrawal refused by price guard (enforce mode)', { transactionId: transaction_id, reasons: r.reasons });
      res.status(503).type('html').send(html.pricingPage('The exchange rate did not match an independent source. Nothing has been locked or sent. Try again later.', 'Sales are paused for a price check'));
      return;
    }
    res.type('html').send(lockedPage(transaction_id, r.quote));
  } catch (err) {
    log.error('withdrawal confirm failed', { transactionId: transaction_id, error: err instanceof Error ? err.message : String(err) });
    res.status(502).type('html').send(html.messagePage({ title: 'We could not lock the rate', body: 'Nothing was sent. Go back and try again.' }));
  }
});

// ── POST complete: perform the money movement ───────────────────────────────────
sep24Router.post('/interactive/complete', async (req, res) => {
  const { transaction_id } = req.body as Record<string, string>;
  if (!transaction_id) { res.status(400).send('Missing transaction_id'); return; }

  let tx: Record<string, any>;
  try { tx = await fetchTransaction(transaction_id); }
  catch (err) { platformError(res, transaction_id, err); return; }

  // ── Strategy config checks ──────────────────────────────────────────────────
  const strategy = await pool.query('SELECT config FROM nordstern.strategy_config ORDER BY version DESC LIMIT 1').then(r => r.rows[0]?.config ?? null);
  if (strategy && (strategy.emergencyStop || strategy.maintenanceMode)) {
    res.status(503).type('html').send(html.pausedPage());
    return;
  }

  // ── KYC enforcement (money-affecting precondition) ──────────────────────────
  // The GET /interactive gate only controls DISPLAY. Money actually moves here, so
  // KYC must be enforced SERVER-SIDE — otherwise this endpoint can be POSTed
  // directly to bypass the iframe. Same principle as the amount/destination:
  // never trust the client form. Covers deposit (USDC release) and withdrawal
  // (the pending_user_transfer_start transition the poller later acts on).
  const account = resolveAccount(tx);
  if ((await kyc.getStatus(account).catch(() => 'NEEDS_INFO')) !== 'ACCEPTED') {
    res.status(403).type('html').send(html.verifyFirstPage(transaction_id));
    return;
  }

  const kind = tx.kind ?? 'deposit';
  // Same '0'-vs-null handling as GET /interactive — see note there.
  const apAmount = tx.amount_expected?.amount;
  const rawAmount = (apAmount && Number(apAmount) > 0) ? apAmount : await getStoredAmount(transaction_id);
  if (!rawAmount || Number(rawAmount) <= 0) {
    res.status(400).type('html').send(html.amountNeededPage(transaction_id));
    return;
  }
  const usdcAmount = rawAmount;
  if (strategy) {
    const amt = Number(usdcAmount);
    if (amt < strategy.minDeposit || amt > strategy.maxDeposit) {
      res.status(400).type('html').send(html.limitPage(transaction_id, Number(usdcAmount), strategy.minDeposit, strategy.maxDeposit));
      return;
    }
  }
  const memo = generateMemo(transaction_id);

  try {
    // ── Withdrawal: record the expected transfer; detection/payout is Phase C ──
    if (kind === 'withdrawal') {
      // "I have sent" is only meaningful against a LOCKED quote — otherwise there is nothing agreed to pay out against.
      const q = await getQuote(transaction_id);
      if (!q) {
        res.status(409).type('html').send(html.confirmFirstPage(transaction_id));
        return;
      }
      if (isExpired(q)) { res.type('html').send(lockedPage(transaction_id, q)); return; }
      await patchTransaction(transaction_id, {
        status: 'pending_user_transfer_start', memo: q.memo, memo_type: 'text',
      });
      res.type('html').send(html.awaitingFundsPage(transaction_id, q));
      return;
    }

    // ── Deposit on-ramp ──────────────────────────────────────────────────────
    // Gate on a VERIFIED payment (Razorpay: real; mock/upi: always true), then hand
    // off to the shared, idempotent releaseDeposit — the same function the webhook
    // calls, so a user who closed the tab still gets tokens and neither path can
    // double-send.
    if (!(await deposit.isPaid({ transactionId: transaction_id }))) {
      res.status(402).type('html').send(html.unpaidPage(transaction_id));
      return;
    }

    const outcome = await releaseDeposit(transaction_id);

    if (outcome.kind === 'already') {
      res.type('html').send(html.alreadyDonePage());
      return;
    }
    if (outcome.kind === 'not_ready') {
      res.type('html').send(html.finishingPage(transaction_id, outcome.message));
      return;
    }

    res.type('html').send(html.boughtPage(transaction_id, outcome));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[complete] error:', msg);
    // Reflect the failure in Platform state so the tx isn't stuck mid-flight.
    await patchTransaction(transaction_id, { status: 'error', message: msg }).catch(() => {});
    res.status(500).type('html').send(html.failurePage(transaction_id));
  }
});

// ── Razorpay: verify the Checkout callback (webview return path) ─────────────────
// The pop-up's success handler POSTs the order/payment/signature here. We verify the
// HMAC signature AND re-check with Razorpay that the order is paid before marking it
// releasable. The client then submits the hidden /complete form (which releases). The
// webhook is the independent source of truth for the closed-tab case.
sep24Router.post('/razorpay/verify', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, string>;
  const { transaction_id, razorpay_order_id, razorpay_payment_id, razorpay_signature } = b;
  if (!transaction_id || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    res.status(400).json({ ok: false, error: 'Missing verification fields' });
    return;
  }
  try {
    await verifyCheckout({
      transactionId: transaction_id, orderId: razorpay_order_id,
      paymentId: razorpay_payment_id, signature: razorpay_signature,
    });
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[razorpay/verify] error:', msg);
    res.status(400).json({ ok: false, error: 'Payment verification failed', detail: msg });
  }
});

// ── KYC session: create (or reuse) a DIDIT session for this tx's account ─────────
sep24Router.post('/kyc/session', async (req, res) => {
  const transaction_id = (req.query.transaction_id ?? req.body?.transaction_id) as string | undefined;
  if (!transaction_id) { res.status(400).json({ error: 'Missing transaction_id' }); return; }
  try {
    const tx = await fetchTransaction(transaction_id);
    const account = resolveAccount(tx);
    if (!account) { res.status(400).json({ error: 'No account on transaction' }); return; }
    const session = await kyc.startSession(account, transaction_id);
    res.json({ url: session.url, session_token: session.sessionToken, status: session.status });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[kyc/session] error:', msg);
    const friendly = /enough credits|top ?up/i.test(msg)
      ? 'Identity verification is temporarily unavailable (provider not funded). Please try again later.'
      : 'Could not start verification. Please try again.';
    res.status(502).json({ error: friendly, detail: msg });
  }
});

// ── KYC status: current verification status for this tx's account (webview polls) ─
sep24Router.get('/kyc/status', async (req, res) => {
  const transaction_id = req.query.transaction_id as string | undefined;
  if (!transaction_id) { res.status(400).json({ error: 'Missing transaction_id' }); return; }
  try {
    const tx = await fetchTransaction(transaction_id);
    const status = await kyc.getStatus(resolveAccount(tx));
    res.json({ status });
  } catch (err) {
    console.error('[kyc/status] error:', err instanceof Error ? err.message : err);
    res.status(502).json({ status: 'PROCESSING', error: 'status check failed' });
  }
});

// ── more_info_url: user-facing transaction detail (wallets open this) ────────────
// Renders the live Platform state for one transaction — status, amounts, memo,
// destination, and the settling Stellar tx — in the same branded shell as the rest
// of the interactive flow. Read-only. Auto-refreshes while the tx is non-terminal.

// "10.00 USDC" / "₹885.00" from a Platform {amount, asset} object, or null.
function fmtAmount(a: any): string | null {
  if (!a || a.amount == null) return null;
  const asset = String(a.asset ?? '');
  if (asset.includes('INR')) return `₹${a.amount}`;
  const code = asset.startsWith('stellar:') ? asset.split(':')[1] : (asset || ASSET_CODE);
  return `${a.amount} ${code}`;
}

// Served at /more-info (what the AP's more_info_url points at on provisioned anchors). `/transaction` is kept as an alias for
// links already issued and for single-host local dev, but Traefik must NOT route it here: on a shared host `GET /sep24/transaction`
// is the SEP-24 status API (JSON) that wallets and the SDK poll, and belongs to the Anchor Platform.
sep24Router.get(['/more-info', '/transaction'], async (req, res) => {
  const transaction_id = (req.query.transaction_id ?? req.query.id) as string | undefined;
  if (!transaction_id) {
    res.status(400).type('html').send(html.messagePage({ title: 'This link is incomplete', body: 'It does not say which transfer to show. Open the transfer again from your wallet.' }));
    return;
  }

  let tx: Record<string, any>;
  try {
    tx = await fetchTransaction(transaction_id);
  } catch {
    res.status(404).type('html').send(html.messagePage({ title: 'We could not find this transfer', body: 'Check the link, or open the transfer again from your wallet.', reference: transaction_id }));
    return;
  }

  res.type('html').send(html.statusPage({
    id: transaction_id,
    withdrawal: (tx.kind ?? 'deposit') === 'withdrawal',
    status: String(tx.status ?? 'unknown'),
    sends: fmtAmount(tx.amount_in) ?? fmtAmount(tx.amount_expected),
    receives: fmtAmount(tx.amount_out),
    memo: tx.memo, memoType: tx.memo_type, destination: tx.destination_account,
    hash: tx.stellar_transactions?.[0]?.id,
    startedAt: tx.started_at, completedAt: tx.completed_at, message: tx.message,
  }));
});
