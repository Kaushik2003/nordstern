// ─── QrPayProvider seam (international QR payments) ───────────────────────────────────────────────────────────────────
// A vendor behind an interface with a MOCK default. MONEY-SAFETY CONTRACT (the service relies on every point):
//  1. WRITE calls (placeOrder, verify, registerWallet, ensureUser, submitKyc) that cannot tell whether the provider executed them
//     (timeout, dropped connection, 5xx, unparseable body) MUST throw ProviderUnknownError, never "failed". The service never
//     retries an ambiguous placeOrder; it reconciles by reading.
//  2. A definitive refusal (4xx with a code) is ProviderRejectedError; 429 is ProviderRateLimitedError (the request was NOT executed).
//  3. Nothing here ever returns, logs or throws credentials, signatures or KYC data.

export type ProviderErrorKind = 'rejected' | 'rate_limited' | 'unknown' | 'auth';
export class ProviderError extends Error { constructor(public kind: ProviderErrorKind, message: string, public code?: string, public httpStatus?: number) { super(message); this.name = 'ProviderError'; } }
/** The provider definitively refused (4xx with a code): the request had no effect. */
export class ProviderRejectedError extends ProviderError { constructor(message: string, code?: string, httpStatus?: number) { super('rejected', message, code, httpStatus); this.name = 'ProviderRejectedError'; } }
/** 429: not executed. `retryAfterSec` is the provider's own hint. */
export class ProviderRateLimitedError extends ProviderError { constructor(public retryAfterSec: number, message = 'rate limited') { super('rate_limited', message, 'RATE_LIMITED', 429); this.name = 'ProviderRateLimitedError'; } }
/** The outcome of the request is UNKNOWN (it may have been executed). Never retry a write blindly; reconcile. */
export class ProviderUnknownError extends ProviderError { constructor(message: string, httpStatus?: number) { super('unknown', message, 'OUTCOME_UNKNOWN', httpStatus); this.name = 'ProviderUnknownError'; } }
/** Credentials / signature rejected: a configuration problem, not a payment outcome. */
export class ProviderAuthError extends ProviderError { constructor(message: string) { super('auth', message, 'AUTH_FAILED', 401); this.name = 'ProviderAuthError'; } }

export interface QrInfo { isValid: boolean; country: string; qrProvider?: string; beneficiaryName?: string; bankName?: string; accountMasked?: string; amount?: number; currency?: string }
export interface ProviderQuote {
  quoteId: string; fiatAmount: number; fiatCurrency: string; settlementAmount: string; settlementCurrency: 'USDC'; exchangeRate: string;
  protocolFeeUsd?: string; minimumFeeUsd?: string; tenantFeeUsd?: string; expiresAt: string;
}
export interface ProviderOrder {
  orderId: string; status: number; statusLabel: string; depositAddress: string; memo: string; settlementAmount: string;
  expiresAt: string; encodedTransaction: string; tokenAddress?: string;
}
export interface ProviderOrderStatus {
  orderId: string; status: number; statusLabel: string; transactionHash?: string; depositAddress?: string;
  fiatAmount?: number; fiatCurrency?: string; settlementAmount?: string; createdAt?: string; updatedAt?: string;
}
/** An entry of the provider's order list: no quote id, no memo. Matching is by (user, rounded expiry, fiat amount, currency). */
export interface ProviderOrderSummary { orderId: string; statusLabel: string; fiatAmount: string; fiatCurrency: string; cryptoAmount?: string; expiresAt: string; createdAt: string }
export interface VerifyResult { status: 0 | 1 | 2; statusLabel: string; message?: string; reasonCode?: string }
export type MarketStatus = 'APPROVED' | 'PENDING' | 'NOT_STARTED' | 'REJECTED';

export interface SandboxKycProfile {   // direct KYC (sandbox). Never logged, never stored by us.
  email: string; firstName: string; lastName: string; dateOfBirth: string; nationality: string; type: 'PASSPORT' | 'ID_CARD' | 'DRIVERS_LICENSE' | 'RESIDENCE_PERMIT';
  nationalId: string; expiryDate: string; addressLine1: string; city: string; countryOfResidence: string; occupation: string;
}

export interface QrPayProvider {
  readonly name: string;
  ensureUser(): Promise<{ userId: string }>;
  registerWallet(userId: string, address: string): Promise<void>;
  submitKyc(userId: string, profile: SandboxKycProfile): Promise<{ status: string }>;
  marketStatus(userId: string, country: string): Promise<MarketStatus>;
  parseQr(qr: string, o: { country?: string; userId?: string }): Promise<QrInfo>;
  quote(o: { userId: string; qr: string; fiatAmount: number; country: string; fromAddress: string }): Promise<ProviderQuote>;
  placeOrder(quoteId: string): Promise<ProviderOrder>;
  getOrder(orderId: string): Promise<ProviderOrderStatus>;
  listOrders(userId: string, o?: { page?: number; pageSize?: number }): Promise<ProviderOrderSummary[]>;
  verify(orderId: string, transactionHash: string): Promise<VerifyResult>;
}
