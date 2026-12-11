/**
 * Typed errors. Every SDK failure is a `NordsternError` with a stable machine-readable `code`,
 * so callers branch on `err.code` (or `instanceof`) — never on message text.
 *
 * Errors are SANITIZED by construction: they carry the method, path (no query string), HTTP
 * status and the server's own error code/message — never request headers, bodies, tokens or
 * full URLs. `cause` keeps the original low-level error for debugging.
 */
export type ErrorCode =
  | 'network_error' | 'timeout' | 'aborted' | 'invalid_response' | 'invalid_parameter'
  | 'api_error' | 'not_found' | 'rate_limited' | 'service_unavailable'
  | 'no_eligible_anchor' | 'amount_out_of_limits' | 'network_mismatch'
  | 'auth_error' | 'wallet_rejected' | 'session_expired'
  | 'unsupported_asset' | 'invalid_state' | 'payment_failed' | 'outcome_unknown' | 'duplicate_payment';

export interface ErrorContext { method?: string; path?: string; status?: number; apiCode?: string; details?: unknown }

export class NordsternError extends Error {
  readonly code: ErrorCode;
  readonly context: ErrorContext;
  constructor(code: ErrorCode, message: string, opts: { cause?: unknown; context?: ErrorContext } = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.context = opts.context ?? {};
  }
  /** Safe to log or send to telemetry: no `cause`, no secrets. */
  toJSON() { return { name: this.name, code: this.code, message: this.message, ...this.context }; }
}

/** Could not reach the server (DNS, connection refused/reset, TLS). */
export class NetworkError extends NordsternError {
  constructor(message: string, opts: { cause?: unknown; context?: ErrorContext } = {}) { super('network_error', message, opts); }
}
export class TimeoutError extends NordsternError {
  constructor(message: string, opts: { cause?: unknown; context?: ErrorContext } = {}) { super('timeout', message, opts); }
}
/** The caller's AbortSignal fired. Never retried. */
export class AbortedError extends NordsternError {
  constructor(message = 'Request aborted', opts: { cause?: unknown; context?: ErrorContext } = {}) { super('aborted', message, opts); }
}
/** The server answered, but not with something this SDK understands (bad JSON, wrong shape, too large). */
export class InvalidResponseError extends NordsternError {
  constructor(message: string, opts: { cause?: unknown; context?: ErrorContext } = {}) { super('invalid_response', message, opts); }
}
/** Rejected before (or by the server for) invalid input. */
export class InvalidParameterError extends NordsternError {
  constructor(message: string, opts: { cause?: unknown; context?: ErrorContext } = {}) { super('invalid_parameter', message, opts); }
}
/** Any other non-2xx answer; `context.apiCode` is the server's code. */
export class ApiError extends NordsternError {
  constructor(message: string, opts: { code?: ErrorCode; cause?: unknown; context?: ErrorContext } = {}) { super(opts.code ?? 'api_error', message, opts); }
}
export class NotFoundError extends ApiError {
  constructor(message: string, opts: { context?: ErrorContext } = {}) { super(message, { code: 'not_found', ...opts }); }
}
export class RateLimitedError extends ApiError {
  /** Server-suggested wait, when it sent Retry-After. */
  readonly retryAfterMs?: number;
  constructor(message: string, opts: { retryAfterMs?: number; context?: ErrorContext } = {}) {
    super(message, { code: 'rate_limited', ...opts });
    this.retryAfterMs = opts.retryAfterMs;
  }
}
export class ServiceUnavailableError extends ApiError {
  constructor(message: string, opts: { context?: ErrorContext } = {}) { super(message, { code: 'service_unavailable', ...opts }); }
}
export class NoEligibleAnchorError extends ApiError {
  constructor(message: string, opts: { context?: ErrorContext } = {}) { super(message, { code: 'no_eligible_anchor', ...opts }); }
}
/** The amount is outside every eligible anchor's limits; `context.details` lists them. */
export class AmountOutOfLimitsError extends ApiError {
  constructor(message: string, opts: { context?: ErrorContext } = {}) { super(message, { code: 'amount_out_of_limits', ...opts }); }
}

export type AuthFailureReason =
  | 'invalid_challenge' | 'challenge_expired' | 'tampered_signature' | 'rejected_by_anchor' | 'invalid_token' | 'anchor_misconfigured';

/** Authentication failed; `reason` is stable and machine-readable. Never carries tokens or signed XDR. */
export class AuthError extends NordsternError {
  constructor(public readonly reason: AuthFailureReason, message: string, opts: { cause?: unknown; context?: ErrorContext } = {}) {
    super('auth_error', message, opts);
  }
}
/** The wallet declined, failed or could not sign. Nothing was sent to the anchor. */
export class WalletRejectedError extends NordsternError {
  constructor(message = 'The wallet did not sign the request', opts: { cause?: unknown; context?: ErrorContext } = {}) { super('wallet_rejected', message, opts); }
}
/** A session was used after it expired (or for another anchor/network/host). Re-authenticate. */
export class SessionExpiredError extends NordsternError {
  constructor(message = 'The session has expired: authenticate again', opts: { context?: ErrorContext } = {}) { super('session_expired', message, opts); }
}

/** The anchor does not offer this asset (code + issuer). */
export class UnsupportedAssetError extends NordsternError {
  constructor(message: string, opts: { context?: ErrorContext } = {}) { super('unsupported_asset', message, opts); }
}
/** The transaction is not in a state that allows this action (e.g. paying a withdrawal that is not awaiting payment). */
export class TransactionStateError extends NordsternError {
  constructor(public readonly status: string, message: string, opts: { context?: ErrorContext } = {}) { super('invalid_state', message, opts); }
}
/** The Stellar transaction DEFINITELY did not succeed (rejected, failed on-chain, or expired unapplied). Safe to start over. */
export class PaymentFailedError extends NordsternError {
  constructor(public readonly reason: string, message: string, opts: { hash?: string; cause?: unknown; context?: ErrorContext } = {}) {
    super('payment_failed', message, opts); this.hash = opts.hash;
  }
  readonly hash?: string;
}
/**
 * We cannot tell whether the payment happened. DO NOT pay again. `hash` identifies the Stellar
 * transaction: resolve it with `withdrawals.recheck()` (or look it up on any explorer) first.
 */
export class OutcomeUnknownError extends NordsternError {
  constructor(public readonly hash: string, message: string, opts: { cause?: unknown; context?: ErrorContext } = {}) { super('outcome_unknown', message, opts); }
}
/** A payment for this anchor transaction is already in flight, done, or unresolved. */
export class DuplicatePaymentError extends NordsternError {
  constructor(public readonly hash: string | undefined, message: string) { super('duplicate_payment', message); }
}

/** The API, an anchor or a challenge is on a different Stellar network than this client is configured for. */
export class NetworkMismatchError extends NordsternError {
  constructor(public readonly expected: string, public readonly actual: string, opts: { what?: string; context?: ErrorContext } = {}) {
    super('network_mismatch', `${opts.what ?? 'Server'} is on "${actual}" but this client is configured for "${expected}"`, { context: opts.context });
  }
}

export const isNordsternError = (e: unknown): e is NordsternError => e instanceof NordsternError;

/** Map the aggregator's `{error:{code,message,details?}}` + HTTP status to a typed error. */
export function errorFromResponse(
  status: number, body: unknown, ctx: { method: string; path: string }, retryAfterMs?: number,
): NordsternError {
  const b = body as { error?: unknown; title?: unknown; extras?: { result_codes?: unknown } } | null;
  const raw = b?.error ?? (typeof b?.title === 'string' ? { message: b.title.slice(0, 200), details: b.extras?.result_codes } : undefined);
  // Aggregator: {error:{code,message,details}}. SEP servers: {error:"text"}.
  const e = (typeof raw === 'string' ? { message: raw.slice(0, 200) } : raw) as { code?: unknown; message?: unknown; details?: unknown } | undefined;
  // Aggregator: {error:{code}}. Business-server customer APIs: {error:"text", code:"…"} (top-level code).
  const topCode = (body as { code?: unknown } | null)?.code;
  const apiCode = typeof e?.code === 'string' ? e.code : typeof topCode === 'string' ? topCode : undefined;
  const message = typeof e?.message === 'string' && e.message ? e.message : `Request failed with HTTP ${status}`;
  const context: ErrorContext = { ...ctx, status, apiCode, ...(e?.details !== undefined ? { details: e.details } : {}) };
  if (apiCode === 'amount_out_of_limits') return new AmountOutOfLimitsError(message, { context });
  if (apiCode === 'no_eligible_anchor') return new NoEligibleAnchorError(message, { context });
  if (apiCode === 'invalid_request') return new InvalidParameterError(message, { context });
  if (status === 404) return new NotFoundError(message, { context });
  if (status === 429) return new RateLimitedError(message, { retryAfterMs, context });
  if (status === 502 || status === 503 || status === 504) return new ServiceUnavailableError(message, { context });
  return new ApiError(message, { context });
}
