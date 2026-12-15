import BigNumber from 'bignumber.js';
import { StrKey } from '@stellar/stellar-sdk';
import { raceAbort } from './abort.js';
import { type IssuedAsset, NATIVE, formatAsset } from './assets.js';
import type { ClientContext } from './context.js';
import {
  InvalidParameterError, InvalidResponseError, OutcomeUnknownError, PaymentFailedError, TransactionStateError, UnsupportedAssetError,
} from './errors.js';
import { type Money, money, parseAmount } from './money.js';
import {
  type LedgerEntry, type MemoSpec, type PaymentReceipt, type PaymentRecord, PaymentLedger, Payments, buildPaymentTx, buildTrustlineTx, verifyPaymentTx, verifyTrustlineTx,
} from './payments.js';
import type { InteractiveTransaction, Sep24Api, StartOptions } from './sep24.js';
import type { Session } from './sessions.js';
import type { AnchorTransaction } from './transactionModel.js';
import type { WalletAdapter } from './wallet.js';

/** Everything a user should see before a withdrawal payment is signed. */
export interface PaymentSummary {
  anchorId: string;
  anchorHomeDomain: string;
  transactionId: string;
  /** The account that will pay (and sign). */
  from: string;
  /** The anchor's receiving account. */
  destination: string;
  /** Includes the ISSUER: show it, a same-ticker asset from another issuer is a different asset. */
  asset: IssuedAsset;
  amount: string;
  /** Show type AND value: the anchor credits the payment by memo. */
  memo: MemoSpec;
  networkFee: Money;
  network: string;
}

export interface PayTarget {
  id: string;
  /** Full identity (code + issuer) of the asset being withdrawn. */
  asset: IssuedAsset;
  /** The amount the user asked for up front, if any. */
  requestedAmount?: string;
  kind?: 'deposit' | 'withdrawal';
}

export interface PayOptions {
  wallet: WalletAdapter;
  signal?: AbortSignal;
  /**
   * Last chance for the app to show `PaymentSummary` and let the user decline (return false). REQUIRED when the
   * amount was chosen inside the interactive flow, because then the SDK has nothing to compare it against.
   */
  approve?: (summary: PaymentSummary) => boolean | Promise<boolean>;
  /** Accept an `amount_in` different from `requestedAmount`. Off by default: a changed amount is refused. */
  allowAmountChange?: boolean;
  /**
   * Called after the wallet has signed and the result was verified, immediately BEFORE the transaction is sent.
   * PERSIST the record durably here (database, not memory). If this throws, nothing is sent. After a crash or
   * restart, pass the stored record to `withdrawals.recover()` before ever paying that transaction again.
   */
  onBeforeSubmit?: (record: PaymentRecord) => void | Promise<void>;
  /**
   * If the submit result is lost, how long this call keeps trying to settle it before returning `OutcomeUnknownError`
   * (default 90s; `Infinity` = until the transaction can no longer be applied). Running out of time is never treated as failure.
   */
  resolveTimeoutMs?: number;
}

export interface TrustlineSummary { kind: 'trustline'; asset: IssuedAsset; networkFee: Money; reserveXlm: string; network: string }
export type TrustlineResult = { status: 'already_trusted' } | ({ status: 'added' } & PaymentReceipt);

export type PaymentCheck = { status: 'confirmed'; receipt: PaymentReceipt } | { status: 'failed_on_chain' } | { status: 'not_found' };

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const XLM_RESERVE = new BigNumber('0.5');

/** Wallet-facing money movement shared by deposits (trustline) and withdrawals (payment). */
class Flows {
  readonly payments: Payments;
  readonly ledger = new PaymentLedger();
  constructor(readonly ctx: ClientContext, readonly api: Sep24Api, payments: Payments) { this.payments = payments; }

  feeMoney(): Money {
    return money(NATIVE, new BigNumber(this.ctx.config.baseFeeStroops).dividedBy(1e7).toFixed(7));
  }

  /** Run `work` at most once per key, recording its outcome so repeats join, replay or are refused. */
  guarded(key: string, signal: AbortSignal | undefined, work: (entry: LedgerEntry) => Promise<PaymentReceipt>): Promise<PaymentReceipt> {
    const existing = this.ledger.guard(key);                       // throws DuplicatePaymentError if unresolved
    if (existing) return raceAbort(Promise.resolve(existing), signal);
    const entry: LedgerEntry = { state: 'in_progress' };
    const run = work(entry);
    entry.promise = run;
    this.ledger.set(key, entry);
    run.then(
      (r) => { entry.state = 'confirmed'; entry.receipt = r; },
      (e) => { entry.state = e instanceof OutcomeUnknownError ? 'unknown' : 'failed'; if (e instanceof OutcomeUnknownError) entry.hash = e.hash; },
    );
    run.catch(() => {});
    return run;
  }
}

export class DepositsResource {
  constructor(private readonly flows: Flows) {}
  private get api() { return this.flows.api; }

  /**
   * Start a SEP-24 deposit. Returns the anchor's interactive URL: the user completes KYC and the
   * fiat payment THERE. The SDK never bypasses, pre-fills or automates either step.
   */
  start(session: Session, opts: StartOptions): Promise<InteractiveTransaction> { return this.api.start('deposit', session, opts); }

  /** Can this account receive `asset` right now? A deposit sits in `pending_trust` until it can. */
  async canReceive(session: Session, asset: IssuedAsset, signal?: AbortSignal): Promise<{ accountExists: boolean; hasTrustline: boolean; authorized: boolean }> {
    await this.api.requireSession(session, signal);
    // A contract (C…) account holds assets as contract balances: no trustline, nothing to add, nothing to authorise.
    if (session.authMethod === 'sep45') return { accountExists: true, hasTrustline: true, authorized: true };
    const acct = await this.flows.payments.horizon.loadAccount(session.account, signal);
    const t = acct?.trustline(asset);
    return { accountExists: !!acct, hasTrustline: !!t, authorized: t?.authorized ?? false };
  }

  /**
   * Add a trustline for `asset` (the transaction is built and re-verified locally; the wallet only signs).
   * Needs ~0.5 XLM of free balance for the extra reserve plus the fee.
   */
  async addTrustline(session: Session, asset: IssuedAsset, opts: { wallet: WalletAdapter; signal?: AbortSignal; approve?: (s: TrustlineSummary) => boolean | Promise<boolean> }): Promise<TrustlineResult> {
    if (session.authMethod === 'sep45') throw new InvalidParameterError('Contract (C…) accounts have no trustlines: nothing to add');
    const { ctx, payments } = this.flows;
    const { resolved } = await this.api.requireSession(session, opts.signal);
    if (asset.kind !== 'stellar') throw new InvalidParameterError('`asset` must be an issued Stellar asset (code + issuer)');
    if (!resolved.anchor.assets.some((a) => a.code === asset.code && a.issuer === asset.issuer)) {
      throw new UnsupportedAssetError(`Anchor "${session.anchorId}" does not offer ${asset.code} from that issuer`);
    }
    const key = `trust|${ctx.config.network}|${session.account}|${formatAsset(asset)}`;
    const existingAcct = await payments.horizon.loadAccount(session.account, opts.signal);
    if (!existingAcct) throw new PaymentFailedError('account_not_found', 'The account does not exist on the network yet (it needs XLM first)');
    if (existingAcct.trustline(asset)) return { status: 'already_trusted' };
    try {
      const receipt = await this.flows.guarded(key, opts.signal, async (entry) => {
      const fee = new BigNumber(ctx.config.baseFeeStroops).dividedBy(1e7);
      if (existingAcct.spendableNative.lt(XLM_RESERVE.plus(fee))) throw new PaymentFailedError('insufficient_xlm', 'Not enough free XLM to add a trustline (needs 0.5 XLM reserve plus the fee)');
      if (opts.approve && !(await opts.approve({ kind: 'trustline', asset, networkFee: this.flows.feeMoney(), reserveXlm: '0.5', network: ctx.config.network }))) {
        throw new PaymentFailedError('declined', 'Declined by the user; nothing was sent');
      }
      const fresh = (await payments.horizon.loadAccount(session.account, opts.signal))!;
      if (fresh.trustline(asset)) throw new PaymentFailedError('already_trusted', 'The trustline already exists');   // appeared meanwhile
      const spec = { source: session.account, sequence: fresh.sequence, asset, networkPassphrase: ctx.config.networkPassphrase, baseFeeStroops: ctx.config.baseFeeStroops, nowSec: Math.floor(ctx.now() / 1000) };
      const tx = verifyTrustlineTx(buildTrustlineTx(spec).toXDR(), spec);
      entry.hash = tx.hash().toString('hex'); entry.maxTimeSec = Number(tx.timeBounds!.maxTime);
      return payments.signAndSubmit(tx, session.account, opts.wallet, { signal: opts.signal });
      });
      return { status: 'added', ...receipt };
    } catch (e) {
      if (e instanceof PaymentFailedError && e.reason === 'already_trusted') return { status: 'already_trusted' };
      throw e;
    }
  }
}

export class WithdrawalsResource {
  constructor(private readonly flows: Flows) {}
  private get api() { return this.flows.api; }

  /** Start a SEP-24 withdrawal; the user completes KYC and the payout details in the anchor's interactive page. */
  start(session: Session, opts: StartOptions): Promise<InteractiveTransaction> {
    if (session.authMethod === 'sep45') return Promise.reject(new InvalidParameterError('Withdrawals from contract (C…) accounts are not supported yet; use a classic wallet'));
    return this.api.start('withdrawal', session, opts);
  }

  /**
   * Send the on-chain payment for a withdrawal that is `pending_user_transfer_start`.
   *
   * Before the wallet is ever asked to sign, the SDK has (1) re-fetched the anchor's instructions and checked status,
   * deadline, receiving account, memo, asset ISSUER and amount, (2) checked balances/trustlines on-chain, (3) let the
   * app show a `PaymentSummary`, (4) re-fetched the instructions to make sure nothing changed, and (5) BUILT the
   * transaction locally and re-verified it field by field. The anchor never supplies transaction XDR.
   *
   * Safe against double-pay: a repeat call joins the one in flight, returns the confirmed receipt, or throws
   * `DuplicatePaymentError` while an earlier outcome is unresolved. If the outcome cannot be established you get
   * `OutcomeUnknownError` with the hash — do NOT pay again; call `recheck()`.
   */
  pay(session: Session, target: PayTarget, opts: PayOptions): Promise<PaymentReceipt> {
    if (session.authMethod === 'sep45') return Promise.reject(new InvalidParameterError('Withdrawals from contract (C…) accounts are not supported yet; use a classic wallet'));
    if (!target || typeof target.id !== 'string' || !ID.test(target.id)) return Promise.reject(new InvalidParameterError('Invalid transaction id'));
    if (!target.asset || target.asset.kind !== 'stellar') return Promise.reject(new InvalidParameterError('`asset` must be an issued Stellar asset (code + issuer)'));
    if (target.kind && target.kind !== 'withdrawal') return Promise.reject(new InvalidParameterError('Only withdrawals are paid by the user; this is a deposit'));
    const key = `pay|${this.flows.ctx.config.network}|${session.anchorId}|${session.account}|${target.id}`;
    try { return this.flows.guarded(key, opts.signal, (entry) => this.doPay(session, target, opts, entry)); }
    catch (e) { return Promise.reject(e); }
  }

  /** Re-establish the outcome of a payment whose result was unknown. Never submits anything. */
  async recheck(session: Session, transactionId: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<PaymentReceipt> {
    const { ctx, ledger, payments } = this.flows;
    const key = `pay|${ctx.config.network}|${session.anchorId}|${session.account}|${transactionId}`;
    const e = ledger.get(key);
    if (!e) throw new InvalidParameterError('This client has no record of a payment for that transaction (use checkPayment(hash) if you saved the hash)');
    if (e.state === 'confirmed' && e.receipt) return e.receipt;
    if (e.state === 'in_progress' && e.promise) return raceAbort(e.promise, opts.signal);
    if (e.state !== 'unknown' || !e.hash || !e.maxTimeSec) throw new InvalidParameterError('There is nothing to re-check for that transaction');
    try {
      const r = await payments.resolve(e.hash, e.maxTimeSec, opts.signal, { untilDeadline: true, softLimitMs: opts.timeoutMs });
      e.state = 'confirmed'; e.receipt = r; return r;
    } catch (err) {
      if (err instanceof PaymentFailedError) ledger.delete(key);       // definitively did not happen: a new attempt is allowed
      throw err;
    }
  }

  /**
   * After a crash/restart: settle a payment recorded via `onBeforeSubmit` BEFORE doing anything else with that
   * transaction. Resolves to the receipt if it happened; throws `PaymentFailedError` if it definitively did not
   * (then paying again is allowed) or `OutcomeUnknownError` if it still cannot be established (do not pay).
   * It also re-arms this instance's duplicate guard for that transaction. Never submits anything.
   */
  async recover(session: Session, record: PaymentRecord, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<PaymentReceipt> {
    const { ctx, ledger } = this.flows;
    const r = record as Partial<PaymentRecord> | undefined;
    if (!r || r.v !== 1 || typeof r.hash !== 'string' || !/^[0-9a-f]{64}$/.test(r.hash) || typeof r.anchorTransactionId !== 'string' || !ID.test(r.anchorTransactionId)
      || !Number.isInteger(r.maxTimeSec) || (r.maxTimeSec as number) <= 0) throw new InvalidParameterError('Invalid payment record');
    if (r.network !== ctx.config.network || r.anchorId !== session.anchorId || r.account !== session.account) {
      throw new InvalidParameterError('This payment record belongs to a different network, anchor or account than the session');
    }
    const key = `pay|${ctx.config.network}|${session.anchorId}|${session.account}|${r.anchorTransactionId}`;
    const existing = ledger.get(key);
    if (existing?.state === 'confirmed' && existing.receipt) return existing.receipt;
    if (!existing || existing.state === 'failed') ledger.set(key, { state: 'unknown', hash: r.hash, maxTimeSec: r.maxTimeSec });
    return this.recheck(session, r.anchorTransactionId, opts);
  }

  /** One-shot lookup of a Stellar transaction hash you saved (e.g. across a restart). `not_found` is NOT proof it didn't happen. */
  async checkPayment(hash: string, opts: { signal?: AbortSignal } = {}): Promise<PaymentCheck> {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new InvalidParameterError('Invalid transaction hash');
    const t = await this.flows.payments.horizon.findTransaction(hash, opts.signal);
    if (!t) return { status: 'not_found' };
    return t.successful ? { status: 'confirmed', receipt: { hash, ledger: t.ledger } } : { status: 'failed_on_chain' };
  }

  // ── the payment itself ───────────────────────────────────────────────────────
  private async doPay(session: Session, target: PayTarget, opts: PayOptions, entry: LedgerEntry): Promise<PaymentReceipt> {
    const { ctx, api, payments } = this.flows;
    const { horizon } = payments;
    const { signal } = opts;
    const fetchTx = () => api.fetch(session, target.id, { kind: 'withdrawal', hint: { asset: target.asset }, signal });

    // 1. The anchor's instructions, fully validated.
    const first = this.readInstructions(await fetchTx(), session, target, opts);

    // 2. On-chain preconditions (so we never ask a user to approve something that cannot work).
    const fee = new BigNumber(ctx.config.baseFeeStroops).dividedBy(1e7);
    const need = new BigNumber(first.amount);
    const [src, dst] = await Promise.all([horizon.loadAccount(session.account, signal), horizon.loadAccount(first.destination, signal)]);
    if (!src) throw new PaymentFailedError('account_not_found', 'Your account does not exist on the network');
    const line = src.trustline(target.asset);
    if (!line || !line.authorized) throw new PaymentFailedError('no_trustline', `Your account cannot hold ${target.asset.code} from this issuer`);
    if (line.available.lt(need)) throw new PaymentFailedError('insufficient_balance', 'Insufficient balance for this withdrawal');
    if (src.spendableNative.lt(fee)) throw new PaymentFailedError('insufficient_xlm', 'Not enough free XLM to pay the network fee');
    if (!dst) throw new InvalidResponseError('The anchor\'s receiving account does not exist on the network');
    if (first.destination !== target.asset.issuer && !dst.trustline(target.asset)?.authorized) {
      throw new InvalidResponseError(`The anchor\'s receiving account cannot hold ${target.asset.code}`);
    }

    // 3. The user sees exactly what will be signed, and can say no.
    const summary: PaymentSummary = {
      anchorId: session.anchorId, anchorHomeDomain: session.homeDomain, transactionId: target.id, from: session.account, destination: first.destination,
      asset: target.asset, amount: first.amount, memo: first.memo, networkFee: this.flows.feeMoney(), network: ctx.config.network,
    };
    if (opts.approve && !(await opts.approve(summary))) throw new PaymentFailedError('declined', 'Declined by the user; nothing was sent');

    // 4. Anchor instructions must be EXACTLY as approved (they could change while the user was deciding).
    const again = this.readInstructions(await fetchTx(), session, target, opts);
    if (again.destination !== first.destination || again.amount !== first.amount || again.memo.type !== first.memo.type || again.memo.value !== first.memo.value) {
      throw new TransactionStateError('changed', 'The anchor changed the payment instructions while waiting for approval; nothing was sent');
    }

    // 5. Build locally, from a FRESH sequence number (the 5-minute validity clock starts here), and re-verify.
    const fresh = await horizon.loadAccount(session.account, signal);
    if (!fresh) throw new PaymentFailedError('account_not_found', 'Your account does not exist on the network');
    const spec = {
      source: session.account, sequence: fresh.sequence, destination: first.destination, asset: target.asset, amount: first.amount, memo: first.memo,
      networkPassphrase: ctx.config.networkPassphrase, baseFeeStroops: ctx.config.baseFeeStroops, nowSec: Math.floor(ctx.now() / 1000),
    };
    const tx = verifyPaymentTx(buildPaymentTx(spec).toXDR(), spec);
    entry.hash = tx.hash().toString('hex');
    entry.maxTimeSec = Number(tx.timeBounds!.maxTime);

    // 6. Sign (wallet) → verify what it returned → submit → resolve.
    const record: PaymentRecord = {
      v: 1, hash: entry.hash, anchorId: session.anchorId, anchorTransactionId: target.id, account: session.account, network: ctx.config.network,
      maxTimeSec: entry.maxTimeSec, asset: formatAsset(target.asset), amount: first.amount,
    };
    return payments.signAndSubmit(tx, session.account, opts.wallet, { signal, resolveTimeoutMs: opts.resolveTimeoutMs, beforeSubmit: opts.onBeforeSubmit ? () => opts.onBeforeSubmit!(record) : undefined });
  }

  /** Validate an anchor transaction as "ready to be paid by this user for this asset". */
  private readInstructions(tx: AnchorTransaction, session: Session, target: PayTarget, opts: PayOptions): { destination: string; amount: string; memo: MemoSpec } {
    const { ctx } = this.flows;
    if (tx.status !== 'pending_user_transfer_start') {
      throw new TransactionStateError(tx.status, tx.status === 'incomplete'
        ? 'The interactive step is not finished yet (status "incomplete"): nothing to pay'
        : `This withdrawal is not awaiting payment (status "${tx.status}")`);
    }
    if (tx.userActionRequiredBy && tx.userActionRequiredBy.getTime() <= ctx.now()) throw new TransactionStateError('expired', 'The anchor\'s deadline for this payment has passed');
    const w = tx.withdrawal;
    if (!w?.anchorAccount || !StrKey.isValidEd25519PublicKey(w.anchorAccount)) throw new InvalidResponseError('The anchor did not provide a valid receiving account');
    if (w.anchorAccount === session.account) throw new InvalidResponseError('The anchor\'s receiving account is the user\'s own account');
    if (!w.memo) throw new InvalidResponseError('The anchor did not provide a memo; a payment without one cannot be attributed to this withdrawal');
    const amountIn = tx.amountIn;
    if (!amountIn || amountIn.asset.kind !== 'stellar' || amountIn.asset.code !== target.asset.code || amountIn.asset.issuer !== target.asset.issuer) {
      throw new InvalidResponseError('The anchor expects a different asset than the one requested');
    }
    const amount = parseAmount(amountIn.amount);
    if (target.requestedAmount !== undefined) {
      if (!new BigNumber(amount).isEqualTo(parseAmount(target.requestedAmount)) && !opts.allowAmountChange) {
        throw new PaymentFailedError('amount_mismatch', `The anchor expects ${amount} ${target.asset.code}, not the ${parseAmount(target.requestedAmount)} that was requested; nothing was sent`);
      }
    } else if (!opts.approve) {
      throw new InvalidParameterError('The amount was chosen in the anchor\'s interactive flow, so the SDK cannot check it: pass `approve` so the user confirms the exact amount');
    }
    return { destination: w.anchorAccount, amount, memo: w.memo };
  }
}

export function createFlows(ctx: ClientContext, api: Sep24Api, payments: Payments) {
  const flows = new Flows(ctx, api, payments);
  return { deposits: new DepositsResource(flows), withdrawals: new WithdrawalsResource(flows) };
}
