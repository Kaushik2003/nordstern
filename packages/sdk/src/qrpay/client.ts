import { HttpClient, type HttpOptions } from '../http.js';
import { AbortedError, InvalidParameterError, NordsternError, TransactionStateError, WalletRejectedError } from '../errors.js';
import type { WalletAdapter } from '../wallet.js';
import { TxValidationError, hashOfXdr, validateSignedTx, validateUnsignedOrderTx, type OrderTerms, type ValidationContext } from './validator.js';

// ─── International QR payments (Gaian) from the SDK ────────────────────────────────────────────────────────────────────────
// A capability SEPARATE from deposits/withdrawals. TESTNET only; classic (G…) wallets only. The SDK talks to an anchor's customer API with the
// customer's bearer token; provider credentials and HMAC signing live on the anchor's server and never reach this package. Before a wallet is ever
// asked to sign, the SDK independently re-validates the provider-built transaction (network, payer, USDC issuer PINNED HERE, destination, exact amount,
// memo, fee, time bounds and the time left) and it re-validates what the wallet returns before anything is submitted.

export const QRPAY_TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
export const QRPAY_TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const QRPAY_DEFAULT_MIN_SIGNING_SEC = 45;

export type QrPaymentState = 'order_requested' | 'order_unknown' | 'awaiting_payment' | 'submitting' | 'submitted' | 'submit_unknown' | 'onchain_confirmed' | 'verifying' | 'processing' | 'completed' | 'failed_unpaid' | 'expired_unpaid' | 'rejected' | 'needs_review' | 'resolved';
/** States after which nothing more will happen automatically. `needs_review` waits for an operator. */
export const QRPAY_TERMINAL_STATES: readonly QrPaymentState[] = ['completed', 'failed_unpaid', 'expired_unpaid', 'rejected', 'needs_review', 'resolved'];
export const isTerminalQrPayment = (s: string): boolean => (QRPAY_TERMINAL_STATES as readonly string[]).includes(s);

export interface QrCorridor { country: string; currency: string; name: string; scheme: string; verified: boolean }
export interface QrPayConfig { enabled: boolean; network: 'testnet'; usdcIssuer: string; minSigningSec: number; corridors: QrCorridor[]; kycMode: 'sandbox_direct'; walletKinds: string[] }
export interface QrDetails { country: string; currency: string; scheme: string; beneficiary: string | null; bank: string | null; accountMasked: string | null; fixedAmount: number | null; verifiedCorridor: boolean }
export interface QrPayment {
  id: string; state: QrPaymentState; message: string; reference: string;
  fiatAmount: string; fiatCurrency: string; exchangeRate: string | null;
  /** The exact USDC the wallet will pay (7 dp), fees included. */
  usdcAmount: string | null;
  destination: { beneficiary: string | null; bank: string | null; accountMasked: string | null; country: string };
  fees: { protocolFeeUsd?: string; minimumFeeUsd?: string; tenantFeeUsd?: string; note: string } | null;
  payBy: string | null; remainingSec: number | null; canPay: boolean; xdrToSign: string | null; txHash: string | null;
  /** True when funds left the wallet but the transfer did not complete: they MAY NOT BE RECOVERABLE, no refund is promised. */
  fundsAtRisk: boolean;
  terms: { depositAddress: string; memo: string; usdcIssuer: string; network: 'testnet'; expiresAt: string } | null;
}
export interface QrKycForm { email: string; firstName: string; lastName: string; dateOfBirth: string; nationality: string; type: 'PASSPORT' | 'ID_CARD' | 'DRIVERS_LICENSE' | 'RESIDENCE_PERMIT'; nationalId: string; expiryDate: string; addressLine1: string; city: string; countryOfResidence: string; occupation: string }

export interface QrPayClientOptions {
  /** The anchor's customer API root (for example `https://acme.example.com/biz`); the routes are `<baseUrl>/customer/pay/*`. */
  baseUrl: string;
  /** The customer's bearer token. Sent only to `baseUrl`; never logged or placed in errors. */
  token: string;
  fetch?: typeof fetch; timeoutMs?: number; allowInsecureHttp?: boolean;
  /** Seconds the customer needs to sign and submit. Orders with less time left are refused. Default 45. */
  minSigningSec?: number;
  /** Override only for another testnet USDC deployment; the default is Circle's testnet issuer. Never taken from the server. */
  usdcIssuer?: string;
  now?: () => number; sleep?: (ms: number) => Promise<void>;
}
export interface ApproveOptions { signal?: AbortSignal; /** Seconds that must remain after the wallet returns (default 8). */ minSubmitSec?: number }
export interface TrackOptions { signal?: AbortSignal; intervalMs?: number; timeoutMs?: number; onUpdate?: (p: QrPayment) => void }

export class QrPayClient {
  private http: HttpClient; private token: string; private now: () => number; private sleep: (ms: number) => Promise<void>;
  private issuer: string; private minSigningSec: number;
  constructor(private o: QrPayClientOptions) {
    if (!o.token) throw new InvalidParameterError('A customer token is required');
    const hopts: HttpOptions = { baseUrl: o.baseUrl, fetch: o.fetch, timeoutMs: o.timeoutMs, allowInsecureHttp: o.allowInsecureHttp, maxRetries: 2 };
    this.http = new HttpClient(hopts); this.token = o.token; this.now = o.now ?? Date.now; this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.issuer = o.usdcIssuer ?? QRPAY_TESTNET_USDC_ISSUER; this.minSigningSec = o.minSigningSec ?? QRPAY_DEFAULT_MIN_SIGNING_SEC;
  }
  private auth() { return { authorization: `Bearer ${this.token}` }; }
  private _get<T>(path: string, signal?: AbortSignal) { return this.http.get<T>(`/customer/pay${path}`, { ...this.auth(), signal }); }
  private _post<T>(path: string, body?: unknown, signal?: AbortSignal) { return this.http.post<T>(`/customer/pay${path}`, { ...this.auth(), body: body ?? {}, signal }); }

  config() { return this._get<QrPayConfig>('/config'); }
  profile() { return this._get<{ registered: boolean; address?: string; kycStatus?: string }>('/profile'); }
  setProfile(address: string, kyc?: QrKycForm) { return this._post<{ registered: boolean; kycStatus: string; address: string }>('/profile', { address, ...(kyc ? { kyc } : {}) }); }
  parse(qr: string, country?: string) { return this._post<QrDetails>('/parse', { qr, ...(country ? { country } : {}) }); }
  /** Quote + order in one step. The returned payment carries the exact USDC, fees, recipient and the payment window. NEVER retried automatically. */
  create(i: { qr: string; fiatAmount: number; country: string; payerAddress: string }) { return this._post<QrPayment>('/payments', i); }
  list() { return this._get<{ payments: QrPayment[] }>('/payments').then((r) => r.payments); }
  get(id: string) { return this._get<QrPayment>(`/payments/${encodeURIComponent(id)}`); }
  /** Ask the server to advance this payment now (reconciles against the provider and the ledger). Polling clients use this; webhooks are never needed. */
  refresh(id: string, signal?: AbortSignal) { return this._post<QrPayment>(`/payments/${encodeURIComponent(id)}/refresh`, {}, signal); }

  private ctx(payer: string, minRemainingSec: number): ValidationContext {
    return { networkPassphrase: QRPAY_TESTNET_PASSPHRASE, usdcIssuer: this.issuer, payer, nowMs: this.now(), minRemainingSec, maxFeeStroops: 10_000, maxPaymentUsdc: 25, depositAllowlist: [] };
  }
  private termsOf(p: QrPayment): OrderTerms {
    if (!p.terms || !p.usdcAmount) throw new TransactionStateError('unavailable', 'This payment has nothing to sign.');
    if (p.terms.network !== 'testnet') throw new InvalidParameterError('QR payments are testnet-only');
    if (p.terms.usdcIssuer !== this.issuer) throw new InvalidParameterError('The server named a different USDC issuer than this client pins; refusing.');
    return { depositAddress: p.terms.depositAddress, memo: p.terms.memo, settlementAmount: p.usdcAmount, expiresAt: p.terms.expiresAt };
  }

  /**
   * Validate the offered transaction, ask the wallet to sign it, re-validate the SIGNED transaction (same body, valid signature by the payer), then submit.
   * Nothing is signed that failed validation, and nothing is submitted that is not exactly what was approved. Throws before the wallet is ever asked when
   * the order is expired or has less than `minSigningSec` left.
   */
  async approve(payment: QrPayment, wallet: WalletAdapter, opts: ApproveOptions = {}): Promise<QrPayment> {
    if (payment.state !== 'awaiting_payment' || !payment.xdrToSign) throw new TransactionStateError(payment.state, `This payment is ${payment.state} and cannot be signed.`);
    const payer = await wallet.getPublicKey({ signal: opts.signal }); if (!/^G[A-Z2-7]{55}$/.test(payer)) throw new InvalidParameterError('International payments need a classic (G…) wallet');
    const terms = this.termsOf(payment);
    const check = <T>(f: () => T): T => { try { return f(); } catch (e) { if (e instanceof TxValidationError) throw new TransactionStateError(e.code, `Not signed: ${e.message}`); throw e; } };
    check(() => validateUnsignedOrderTx(payment.xdrToSign!, terms, this.ctx(payer, this.minSigningSec)));
    const expectedHash = hashOfXdr(payment.xdrToSign, QRPAY_TESTNET_PASSPHRASE);
    let signed: string;
    try { signed = await wallet.signTransaction(payment.xdrToSign, { networkPassphrase: QRPAY_TESTNET_PASSPHRASE, address: payer, signal: opts.signal }); }
    catch (e) { if (e instanceof NordsternError) throw e; throw new WalletRejectedError(undefined, { cause: e }); }
    if (typeof signed !== 'string' || !signed) throw new WalletRejectedError('The wallet returned nothing');
    check(() => validateSignedTx(signed, terms, this.ctx(payer, opts.minSubmitSec ?? 8), expectedHash));
    return this._post<QrPayment>(`/payments/${encodeURIComponent(payment.id)}/submit`, { signedXdr: signed }, opts.signal);    // a write: never auto-retried
  }

  /** Poll (via `refresh`) until the payment reaches a terminal state, the timeout elapses (returns the last view) or the signal aborts. */
  async track(id: string, o: TrackOptions = {}): Promise<QrPayment> {
    const interval = Math.max(500, o.intervalMs ?? 3000); const deadline = o.timeoutMs !== undefined ? this.now() + o.timeoutMs : Infinity; let last: QrPayment | undefined; let state = '';
    for (;;) {
      if (o.signal?.aborted) throw new AbortedError();
      try { last = await this.refresh(id, o.signal); } catch (e) { if (e instanceof AbortedError) throw e; if (!last) last = await this.get(id); /* a transient refresh failure is not a payment outcome */ }
      if (last && last.state !== state) { state = last.state; o.onUpdate?.(last); }
      if (last && isTerminalQrPayment(last.state)) return last;
      if (this.now() >= deadline) return last!;
      await this.sleep(interval);
    }
  }
}
export { TxValidationError };
export type { OrderTerms, ValidationContext };
