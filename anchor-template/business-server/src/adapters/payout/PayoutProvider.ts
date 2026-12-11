// ─── PayoutProvider seam (fiat-out) ────────────────────────────────────────────
// Disburses INR to the user after their USDC withdrawal is received on-chain.
//
// MONEY-SAFETY CONTRACT (the poller relies on every point):
//  1. disburse() MUST be idempotent on `idempotencyKey`: the same key can never move money twice, however many times
//     it is sent (Cashfree: transfer_id; RazorpayX: X-Payout-Idempotency).
//  2. When it cannot tell whether the PSP executed the request (timeout, dropped connection, 5xx, lost response) it MUST
//     throw PayoutOutcomeUnknownError — never return 'failed'. The poller then stops sending and asks status() instead.
//  3. Return 'failed' ONLY when the PSP definitively refused / the request provably never left (PayoutNotSentError).
//  4. status() reports what the PSP holds for a key ('not_found' = it never saw it), so an unknown outcome can be
//     resolved without ever blind-retrying a transfer.

export interface PayoutResult {
  status: 'completed' | 'pending' | 'failed';
  reference?: string;  // e.g. bank UTR / PSP payout id
  message?: string;
}

/** The request may or may not have been executed by the PSP. Do NOT retry blindly; resolve with status(). */
export class PayoutOutcomeUnknownError extends Error { constructor(m: string) { super(m); this.name = 'PayoutOutcomeUnknownError'; } }
/** The request provably did not reach/execute at the PSP (e.g. missing credentials): safe to retry. */
export class PayoutNotSentError extends Error { constructor(m: string) { super(m); this.name = 'PayoutNotSentError'; } }

export interface PayoutProvider {
  disburse(args: {
    transactionId: string;
    /** Provider-side idempotency key. The poller always passes the SEP-24 transaction id. */
    idempotencyKey: string;
    inrAmount: string;
    usdcAmount: string;
    destination?: string;  // symbolic in sandbox; real bank/UPI handle in Phase D
  }): Promise<PayoutResult>;
  /** What the PSP holds for this key. Providers that can't answer omit it (their unknown outcomes need an operator). */
  status?(idempotencyKey: string): Promise<PayoutResult | { status: 'not_found' }>;
}
