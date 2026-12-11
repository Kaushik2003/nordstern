import { raceAbort } from './abort.js';
import type { IssuedAsset } from './assets.js';
import type { ClientContext } from './context.js';
import {
  ApiError, InvalidParameterError, NetworkError, RateLimitedError, ServiceUnavailableError, SessionExpiredError, TimeoutError,
} from './errors.js';
import type { InteractiveTransaction, Sep24Api } from './sep24.js';
import type { Session } from './sessions.js';
import type { AnchorTransaction, Sep24Status } from './transactionModel.js';

export interface GetOptions { signal?: AbortSignal; /** The asset you started with (lets amounts without a stated asset be typed). */ asset?: IssuedAsset }

export interface WatchOptions extends GetOptions {
  /** Poll interval in ms. Default 3000; minimum 500 (we do not hammer anchors). */
  intervalMs?: number;
  /** Stop waiting after this long. Default 10 minutes; maximum 24 hours. Throws `TimeoutError`; the transaction is NOT terminal. */
  timeoutMs?: number;
  /** Consecutive transient failures tolerated before giving up. Default 5. */
  maxConsecutiveErrors?: number;
  /** Yield every poll, not just changes. Default false. */
  emitUnchanged?: boolean;
}

const MIN_INTERVAL = 500;
const MAX_TIMEOUT = 24 * 3600_000;

export type TxRef = string | Pick<InteractiveTransaction, 'id' | 'kind' | 'asset'>;

const isTransient = (e: unknown): boolean =>
  e instanceof NetworkError || e instanceof TimeoutError || e instanceof ServiceUnavailableError || e instanceof RateLimitedError
  || (e instanceof ApiError && (e.context.status ?? 0) >= 500);

/** What changed from the user's point of view; used to avoid re-emitting identical polls. */
const signature = (t: AnchorTransaction): string => JSON.stringify([
  t.status, t.updatedAt?.getTime(), t.completedAt?.getTime(), t.amountIn?.amount, t.amountOut?.amount, t.fee?.amount,
  t.stellarTransactionId, t.externalTransactionId, t.message, t.userActionRequiredBy?.getTime(), t.moreInfoUrl, t.kycVerified,
  t.withdrawal?.anchorAccount, t.withdrawal?.memo?.type, t.withdrawal?.memo?.value,
]);

export class TransactionsResource {
  constructor(private readonly ctx: ClientContext, private readonly api: Sep24Api) {}

  private resolveRef(ref: TxRef, o: GetOptions) {
    if (typeof ref === 'string') return { id: ref, kind: undefined, asset: o.asset };
    return { id: ref.id, kind: ref.kind, asset: ref.asset };
  }

  /** One validated snapshot. Ownership, anchor identity and asset issuer are checked exactly as for payments. */
  get(session: Session, ref: TxRef, opts: GetOptions = {}): Promise<AnchorTransaction> {
    const r = this.resolveRef(ref, opts);
    return this.api.fetch(session, r.id, { kind: r.kind, hint: r.asset ? { asset: r.asset } : undefined, signal: opts.signal });
  }

  /**
   * Poll until the transaction reaches a SEP-24 terminal status, yielding each change (first snapshot
   * included; the terminal one is yielded last, then iteration ends). Use `for await`; `break` stops polling.
   *
   * - Cancellation: `signal` aborts immediately, including mid-request and mid-sleep (throws `AbortedError`).
   * - Transient failures (network, timeout, 5xx, 429 — honouring Retry-After) back off and retry up to
   *   `maxConsecutiveErrors`; everything else (404, bad session, malformed data) is thrown at once.
   * - The overall `timeoutMs` bounds the wait. Hitting it is NOT a terminal state: check again later.
   * - If the session expires mid-watch, `SessionExpiredError` is thrown: authenticate again and resume watching.
   */
  async *watch(session: Session, ref: TxRef, opts: WatchOptions = {}): AsyncGenerator<AnchorTransaction, void, void> {
    const interval = opts.intervalMs ?? 3000;
    const timeout = opts.timeoutMs ?? 600_000;
    const maxErrors = opts.maxConsecutiveErrors ?? 5;
    if (!Number.isFinite(interval) || interval < MIN_INTERVAL) throw new InvalidParameterError(`intervalMs must be at least ${MIN_INTERVAL}`);
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > MAX_TIMEOUT) throw new InvalidParameterError('timeoutMs must be between 1 and 86,400,000 (24h)');
    if (!Number.isInteger(maxErrors) || maxErrors < 0 || maxErrors > 20) throw new InvalidParameterError('maxConsecutiveErrors must be an integer between 0 and 20');

    const started = this.ctx.now();
    let last: string | undefined;
    let lastStatus: Sep24Status | undefined;
    let errors = 0;
    for (;;) {
      let wait = interval;
      try {
        const tx = await this.get(session, ref, opts);
        errors = 0;
        lastStatus = tx.status;
        const sig = signature(tx);
        if (opts.emitUnchanged || sig !== last) { last = sig; yield tx; }
        if (tx.terminal) return;
      } catch (e) {
        if (e instanceof ApiError && (e.context.status === 401 || e.context.status === 403)) {
          throw new SessionExpiredError('The anchor no longer accepts this session: authenticate again', { context: { status: e.context.status } });
        }
        if (!isTransient(e) || ++errors > maxErrors) throw e;
        wait = e instanceof RateLimitedError && e.retryAfterMs !== undefined
          ? Math.min(e.retryAfterMs, 60_000)
          : Math.min(interval * 2 ** (errors - 1), 30_000);
      }
      if (this.ctx.now() - started + wait >= timeout) {
        throw new TimeoutError(`Stopped waiting after ${Math.round(timeout / 1000)}s; the transaction is not in a final state${lastStatus ? ` (last status: ${lastStatus})` : ''}. Check again later.`);
      }
      await raceAbort(this.ctx.sleep(wait), opts.signal);
    }
  }

  /** The final snapshot, once the transaction is terminal. */
  async waitForTerminal(session: Session, ref: TxRef, opts: WatchOptions = {}): Promise<AnchorTransaction> {
    let last: AnchorTransaction | undefined;
    for await (const tx of this.watch(session, ref, opts)) last = tx;
    return last!;   // watch() always yields the terminal snapshot before returning
  }

  /**
   * Resolve when the status becomes one of `statuses` OR the transaction turns terminal (check which:
   * e.g. waiting for `pending_user_transfer_start` can also end in `expired`). Same cancellation/timeout rules as `watch`.
   */
  async waitForStatus(session: Session, ref: TxRef, statuses: readonly Sep24Status[], opts: WatchOptions = {}): Promise<AnchorTransaction> {
    if (statuses.length === 0) throw new InvalidParameterError('Give at least one status to wait for');
    for await (const tx of this.watch(session, ref, opts)) if (statuses.includes(tx.status) || tx.terminal) return tx;
    throw new InvalidParameterError('unreachable: watch() ends only on a terminal transaction');
  }
}
