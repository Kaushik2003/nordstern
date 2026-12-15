import BigNumber from 'bignumber.js';
import { Account, Asset, Keypair, Memo, Operation, StrKey, Transaction, TransactionBuilder, type MemoType } from '@stellar/stellar-sdk';
import { raceAbort } from './abort.js';
import type { IssuedAsset } from './assets.js';
import type { ClientContext } from './context.js';
import {
  AbortedError, DuplicatePaymentError, InvalidResponseError, NordsternError, OutcomeUnknownError, PaymentFailedError, WalletRejectedError,
} from './errors.js';
import { type HorizonClient, isDefinitiveRejection, resultCodes } from './horizon.js';
import type { WalletAdapter } from './wallet.js';

export const TX_TIMEOUT_SEC = 300;          // a built transaction is only valid for 5 minutes
export const SIGN_MARGIN_MS = 20_000;       // stop waiting for the wallet this long before the tx expires
export const RESOLVE_GRACE_MS = 30_000;     // Horizon ingestion lag allowance after the tx's maxTime
export const RESOLVE_INTERVAL_MS = 2_000;
/** How long one call keeps trying to settle an uncertain outcome before handing back `OutcomeUnknownError`. */
export const RESOLVE_SOFT_LIMIT_MS = 90_000;

export interface PaymentReceipt { hash: string; ledger: number }

/**
 * What an app must durably store to recover an uncertain payment after a crash or restart. JSON-safe.
 * It is handed to `onBeforeSubmit` BEFORE the transaction is sent.
 */
export interface PaymentRecord {
  v: 1;
  /** Stellar transaction hash (hex). */
  hash: string;
  anchorId: string;
  anchorTransactionId: string;
  account: string;
  network: string;
  /** Unix seconds after which the transaction can no longer be applied. */
  maxTimeSec: number;
  /** Canonical asset id (`stellar:CODE:ISSUER`) and decimal amount, for display/audit. */
  asset: string;
  amount: string;
}
export interface MemoSpec { type: 'text' | 'id' | 'hash'; value: string }

// ─── Building (locally, with stellar-sdk) ──────────────────────────────────────
/** Anchor-supplied memo → a Memo, strictly. Bad data from the anchor is an InvalidResponseError. */
export function buildMemo(m: MemoSpec): Memo {
  try {
    if (m.type === 'text') return Memo.text(m.value);                                   // stellar-sdk enforces <= 28 bytes
    if (m.type === 'id') {
      if (!/^\d{1,20}$/.test(m.value) || BigInt(m.value) > 18_446_744_073_709_551_615n) throw new Error('memo id out of range');
      return Memo.id(m.value);
    }
    const bytes = Buffer.from(m.value, 'base64');                                       // SEP-24: hash memos are base64
    if (bytes.length !== 32 || bytes.toString('base64') !== m.value) throw new Error('memo hash must be 32 bytes, base64');
    return Memo.hash(bytes.toString('hex'));
  } catch (cause) {
    throw new InvalidResponseError('The anchor supplied an invalid payment memo', { cause });
  }
}

export interface PaymentSpec {
  source: string; sequence: string; destination: string; asset: IssuedAsset; amount: string;
  memo: MemoSpec; networkPassphrase: string; baseFeeStroops: number; nowSec: number;
}

export function buildPaymentTx(p: PaymentSpec): Transaction {
  return new TransactionBuilder(new Account(p.source, p.sequence), {
    fee: String(p.baseFeeStroops), networkPassphrase: p.networkPassphrase, memo: buildMemo(p.memo),
    timebounds: { minTime: 0, maxTime: p.nowSec + TX_TIMEOUT_SEC },
  })
    .addOperation(Operation.payment({ destination: p.destination, asset: new Asset(p.asset.code, p.asset.issuer), amount: p.amount }))
    .build();
}

/** A memo in a comparable form: after an XDR round trip a text memo's value is bytes, a built one is a string. */
function memoRepr(m: Memo): string {
  const v = m.value as unknown;
  if (v instanceof Uint8Array) return m.type === 'text' ? Buffer.from(v).toString('utf8') : Buffer.from(v).toString('hex');
  return String(v);
}

const refuse = (why: string) => new PaymentFailedError('verification_failed', `Refusing to sign: ${why}`);

/**
 * INDEPENDENT check of the transaction we are about to put in front of a wallet: re-parse the XDR
 * and compare every field that moves money against what was verified earlier — destination, asset
 * (incl. issuer), amount, memo (type AND value), source, fee, operation count, expiry, sequence.
 * If building and verification ever disagree (a bug, a library change) nothing is signed.
 */
export function verifyPaymentTx(xdr: string, p: PaymentSpec): Transaction {
  let tx: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(xdr, p.networkPassphrase);
    if (!(parsed instanceof Transaction)) throw new Error('fee bump');
    tx = parsed;
  } catch { throw refuse('unreadable transaction'); }
  if (tx.source !== p.source) throw refuse('wrong source account');
  if (tx.operations.length !== 1) throw refuse('unexpected number of operations');
  const op = tx.operations[0]!;
  if (op.type !== 'payment') throw refuse('operation is not a payment');
  if (op.source !== undefined && op.source !== p.source) throw refuse('operation has a different source');
  if (op.destination !== p.destination) throw refuse('wrong destination');
  if (op.asset.isNative() || op.asset.getCode() !== p.asset.code || op.asset.getIssuer() !== p.asset.issuer) throw refuse('wrong asset');
  if (!new BigNumber(op.amount).isEqualTo(p.amount)) throw refuse('wrong amount');
  const want = buildMemo(p.memo);
  if (tx.memo.type !== want.type || memoRepr(tx.memo) !== memoRepr(want)) throw refuse('wrong memo');
  if (tx.fee !== String(p.baseFeeStroops)) throw refuse('unexpected fee');
  if (Number(tx.timeBounds?.maxTime ?? 0) !== p.nowSec + TX_TIMEOUT_SEC || Number(tx.timeBounds?.minTime ?? -1) !== 0) throw refuse('unexpected expiry');
  if (new BigNumber(tx.sequence).minus(p.sequence).toString() !== '1') throw refuse('unexpected sequence number');
  return tx;
}

export interface TrustlineSpec { source: string; sequence: string; asset: IssuedAsset; networkPassphrase: string; baseFeeStroops: number; nowSec: number }
export function buildTrustlineTx(p: TrustlineSpec): Transaction {
  return new TransactionBuilder(new Account(p.source, p.sequence), {
    fee: String(p.baseFeeStroops), networkPassphrase: p.networkPassphrase, timebounds: { minTime: 0, maxTime: p.nowSec + TX_TIMEOUT_SEC },
  }).addOperation(Operation.changeTrust({ asset: new Asset(p.asset.code, p.asset.issuer) })).build();   // default limit = maximum
}
export function verifyTrustlineTx(xdr: string, p: TrustlineSpec): Transaction {
  let tx: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(xdr, p.networkPassphrase);
    if (!(parsed instanceof Transaction)) throw new Error('fee bump');
    tx = parsed;
  } catch { throw refuse('unreadable transaction'); }
  const op = tx.operations[0];
  if (tx.source !== p.source || tx.operations.length !== 1 || op?.type !== 'changeTrust' || (op.source !== undefined && op.source !== p.source)) throw refuse('unexpected trustline transaction');
  const line = op.line as Asset;
  if (!(line instanceof Asset) || line.isNative() || line.getCode() !== p.asset.code || line.getIssuer() !== p.asset.issuer) throw refuse('wrong asset');
  if (op.limit === '0.0000000' || tx.memo.type !== 'none' || tx.fee !== String(p.baseFeeStroops)) throw refuse('unexpected trustline parameters');
  return tx;
}

/** The wallet must return EXACTLY the transaction it was given, plus a valid signature from the paying account. */
export function verifySigned(original: Transaction, signedXdr: unknown, signer: string, networkPassphrase: string): string {
  const fail = (why: string) => new PaymentFailedError('tampered_signature', `Refusing to submit: ${why}`);
  if (typeof signedXdr !== 'string') throw fail('the wallet returned an unexpected value');
  let signed: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
    if (!(parsed instanceof Transaction)) throw new Error('fee bump');
    signed = parsed;
  } catch { throw fail('the wallet returned something that is not a transaction'); }
  const hash = signed.hash();
  if (!hash.equals(original.hash())) throw fail('the wallet returned a different transaction than the one it was given');
  const kp = Keypair.fromPublicKey(signer);
  if (!signed.signatures.some((s) => kp.verify(hash, s.signature()))) throw fail('the transaction is not validly signed by the paying account');
  return signed.toXDR();
}

// ─── Signing, submission and outcome resolution ────────────────────────────────
export class Payments {
  constructor(private readonly ctx: ClientContext, readonly horizon: HorizonClient) {}

  private sleep(ms: number, signal?: AbortSignal) { return raceAbort(this.ctx.sleep(ms), signal); }

  /**
   * Ask the wallet to sign a transaction that has ALREADY been built and verified, re-validate what
   * comes back, then submit. After the signed XDR leaves this function's hands the outcome is only
   * ever "confirmed", "definitely failed" or "unknown (with the hash)" — never a silent guess.
   */
  async signAndSubmit(tx: Transaction, source: string, wallet: WalletAdapter, o: { signal?: AbortSignal; beforeSubmit?: () => void | Promise<void>; resolveTimeoutMs?: number } = {}): Promise<PaymentReceipt> {
    const { signal, beforeSubmit } = o;
    const { config, now } = this.ctx;
    const maxTime = Number(tx.timeBounds!.maxTime);
    const hash = tx.hash().toString('hex');
    const waitMs = maxTime * 1000 - now() - SIGN_MARGIN_MS;
    if (waitMs <= 0) throw new PaymentFailedError('expired', 'The transaction expired before it could be signed', { hash });
    let signedXdr: unknown;
    try {
      signedXdr = await raceAbort(
        wallet.signTransaction(tx.toXDR(), { networkPassphrase: config.networkPassphrase, address: source, signal }), signal,
        { ms: waitMs, error: () => new PaymentFailedError('expired', 'The wallet did not sign in time; nothing was sent', { hash }) },
      );
    } catch (e) {
      if (e instanceof NordsternError) throw e;
      throw new WalletRejectedError(undefined, { cause: e });
    }
    const verified = verifySigned(tx, signedXdr, source, config.networkPassphrase);
    // The point of no return is the NEXT line. If the app cannot durably record this payment first, do not send it:
    // an unrecorded payment that gets lost in a crash is exactly the double-pay scenario this exists to prevent.
    if (beforeSubmit) {
      try { await beforeSubmit(); } catch (cause) {
        throw new PaymentFailedError('not_recorded', 'Refusing to submit: the application could not record the payment first. Nothing was sent.', { hash, cause });
      }
    }
    return this.submit(verified, hash, maxTime, signal, o.resolveTimeoutMs);
  }

  async submit(signedXdr: string, hash: string, maxTimeSec: number, signal?: AbortSignal, resolveTimeoutMs?: number): Promise<PaymentReceipt> {
    try {
      const r = await this.horizon.submit(signedXdr, signal);
      if (r.hash !== hash) throw new InvalidResponseError('Horizon acknowledged a different transaction hash');
      if (!r.successful) throw new PaymentFailedError('failed_on_chain', 'The transaction was included but failed', { hash });
      return { hash, ledger: r.ledger };
    } catch (e) {
      if (e instanceof PaymentFailedError) throw e;
      if (isDefinitiveRejection(e)) {
        const codes = resultCodes(e);
        if (codes.transaction !== 'tx_bad_seq') {
          throw new PaymentFailedError('rejected', `The network rejected the transaction (${[codes.transaction, ...(codes.operations ?? [])].filter(Boolean).join(', ') || `HTTP ${e.context.status}`})`, { hash, cause: e });
        }
        // tx_bad_seq is ALSO what a repeat of an already-applied transaction returns: look before concluding.
        return this.resolve(hash, maxTimeSec, signal, { untilDeadline: false }).catch((err) => {
          if (err instanceof PaymentFailedError && err.reason === 'expired') {
            throw new PaymentFailedError('rejected', 'The network rejected the transaction (tx_bad_seq: the account\'s sequence number changed)', { hash, cause: e });
          }
          throw err;
        });
      }
      // Timeout, dropped connection, 5xx, rate limit, abort mid-flight: we cannot know. Find out.
      return this.resolve(hash, maxTimeSec, signal, { untilDeadline: true, softLimitMs: resolveTimeoutMs });
    }
  }

  /**
   * Find out what happened to `hash`. Returns the receipt, throws PaymentFailedError when it
   * definitively did not happen (failed on-chain, or never included and now past its expiry), or
   * OutcomeUnknownError when it cannot be established (including caller cancellation, and when
   * `softLimitMs` elapses first — so a UI is never stuck for the transaction's whole 5-minute life).
   * "Failed" is concluded ONLY after the expiry, never because the soft limit ran out.
   */
  async resolve(hash: string, maxTimeSec: number, signal?: AbortSignal, o: { untilDeadline: boolean; softLimitMs?: number } = { untilDeadline: true }): Promise<PaymentReceipt> {
    const deadline = maxTimeSec * 1000 + RESOLVE_GRACE_MS;
    const softLimit = o.softLimitMs ?? RESOLVE_SOFT_LIMIT_MS;
    const giveUpAt = softLimit === Infinity ? Infinity : this.ctx.now() + softLimit;
    const unknown = (cause?: unknown) => new OutcomeUnknownError(hash, `Could not confirm whether the payment happened. Do NOT pay again: check transaction ${hash} first (withdrawals.recheck).`, { cause });
    for (;;) {
      if (signal?.aborted) throw unknown(new AbortedError());
      let found: { successful: boolean; ledger: number } | undefined;
      let lookupError: unknown;
      try { found = await this.horizon.findTransaction(hash, signal); } catch (e) { lookupError = e; }
      if (lookupError === undefined) {
        if (found) {
          if (found.successful) return { hash, ledger: found.ledger };
          throw new PaymentFailedError('failed_on_chain', 'The transaction was included but failed', { hash });
        }
        // Horizon says it has no such transaction. That is only FINAL once the transaction can no longer be applied.
        if (!o.untilDeadline || this.ctx.now() > deadline) throw new PaymentFailedError('expired', 'The transaction was not included before it expired', { hash });
        if (this.ctx.now() >= giveUpAt) throw unknown();     // not found YET, and not yet expired: still possibly in flight
      } else if (!o.untilDeadline || this.ctx.now() > deadline || this.ctx.now() >= giveUpAt) {
        throw unknown(lookupError);
      }
      try { await this.sleep(RESOLVE_INTERVAL_MS, signal); } catch (e) { throw unknown(e); }
    }
  }
}

// ─── Duplicate-submission guard ─────────────────────────────────────────────────
export interface LedgerEntry {
  state: 'in_progress' | 'confirmed' | 'unknown' | 'failed';
  hash?: string;
  maxTimeSec?: number;
  receipt?: PaymentReceipt;
  promise?: Promise<PaymentReceipt>;
}

/**
 * In-memory record of payments this client has begun, keyed by anchor transaction. It makes
 * `pay()` idempotent within a process: a second call joins the first, returns the confirmed
 * receipt, or REFUSES while the earlier outcome is unresolved. It is not durable — across restarts
 * the anchor's own status gate (`pending_user_transfer_start`) and the Stellar hash are the backstop.
 */
export class PaymentLedger {
  readonly #entries = new Map<string, LedgerEntry>();
  get(key: string) { return this.#entries.get(key); }
  set(key: string, e: LedgerEntry) { this.#entries.set(key, e); }
  delete(key: string) { this.#entries.delete(key); }
  /** Returns an existing in-flight/confirmed result, or throws if unresolved; `undefined` means "go ahead". */
  guard(key: string): Promise<PaymentReceipt> | PaymentReceipt | undefined {
    const e = this.#entries.get(key);
    if (!e || e.state === 'failed') return undefined;
    if (e.state === 'in_progress' && e.promise) return e.promise;
    if (e.state === 'confirmed' && e.receipt) return e.receipt;
    throw new DuplicatePaymentError(e.hash, 'An earlier payment for this transaction has an unresolved outcome. Do not pay again: call withdrawals.recheck() to resolve it first.');
  }
}

export const isAccount = (a: string) => StrKey.isValidEd25519PublicKey(a);
export type { MemoType };
