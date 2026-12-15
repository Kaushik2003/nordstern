'use client';

// International QR payments client (a capability SEPARATE from buy/sell). Talks only to this anchor's business-server (/biz/customer/pay/*)
// with the ns_customer session cookie; it never sees provider credentials. Testnet only.
import { hashOfXdr, validateSignedTx, validateUnsignedOrderTx, TxValidationError, type OrderTerms, type ValidationContext } from '@/lib/qrpay-vendored/txValidator';

export class PayError extends Error { constructor(public status: number, public code: string, message: string, public retryAfterSec?: number) { super(message); } }

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/biz/customer/pay${path}`, { method, credentials: 'include', headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new PayError(res.status, json?.code ?? 'error', json?.error ?? 'Something went wrong. Nothing was charged.', json?.retryAfterSec);
  return json as T;
}

export interface Corridor { country: string; currency: string; name: string; scheme: string; verified: boolean }
export interface PayConfig { enabled: boolean; network: 'testnet'; usdcIssuer: string; minSigningSec: number; corridors: Corridor[]; kycMode: 'sandbox_direct'; walletKinds: string[] }
export interface QrDetails { country: string; currency: string; scheme: string; beneficiary: string | null; bank: string | null; accountMasked: string | null; fixedAmount: number | null; verifiedCorridor: boolean }
export interface PaymentView {
  id: string; state: string; message: string; reference: string; fiatAmount: string; fiatCurrency: string; exchangeRate: string | null; usdcAmount: string | null;
  destination: { beneficiary: string | null; bank: string | null; accountMasked: string | null; country: string };
  fees: { protocolFeeUsd?: string; minimumFeeUsd?: string; tenantFeeUsd?: string; note: string } | null;
  payBy: string | null; remainingSec: number | null; canPay: boolean; xdrToSign: string | null; txHash: string | null; fundsAtRisk: boolean;
  terms: { depositAddress: string; memo: string; usdcIssuer: string; network: 'testnet'; expiresAt: string } | null;
}
export interface KycForm { email: string; firstName: string; lastName: string; dateOfBirth: string; nationality: string; type: string; nationalId: string; expiryDate: string; addressLine1: string; city: string; countryOfResidence: string; occupation: string }

export const pay = {
  config: () => req<PayConfig>('GET', '/config'),
  profile: () => req<{ registered: boolean; address?: string; kycStatus?: string }>('GET', '/profile'),
  setProfile: (address: string, kyc?: KycForm) => req<{ registered: boolean; kycStatus: string }>('POST', '/profile', { address, ...(kyc ? { kyc } : {}) }),
  parse: (qr: string, country?: string) => req<QrDetails>('POST', '/parse', { qr, ...(country ? { country } : {}) }),
  create: (b: { qr: string; fiatAmount: number; country: string; payerAddress: string }) => req<PaymentView>('POST', '/payments', b),
  list: () => req<{ payments: PaymentView[] }>('GET', '/payments'),
  get: (id: string) => req<PaymentView>('GET', `/payments/${id}`),
  refresh: (id: string) => req<PaymentView>('POST', `/payments/${id}/refresh`),
  submit: (id: string, signedXdr: string) => req<PaymentView>('POST', `/payments/${id}/submit`, { signedXdr }),
};

/** Pinned HERE: the server's claim about the USDC issuer is never trusted (testnet only; mainnet payments do not exist in this build). */
export const PINNED_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

export const TERMINAL = new Set(['completed', 'failed_unpaid', 'expired_unpaid', 'rejected', 'resolved', 'needs_review']);

/** Client-side defence in depth: re-validate the provider-built transaction (the same rules the server enforces) BEFORE the wallet is asked to sign,
 *  and the signed result again BEFORE it is sent back. A hostile or compromised server cannot get a signature over anything else. */
export function ctxFor(p: PaymentView, payer: string, passphrase: string, minRemainingSec: number): ValidationContext {
  return { networkPassphrase: passphrase, usdcIssuer: PINNED_USDC_ISSUER, payer, nowMs: Date.now(), minRemainingSec, maxFeeStroops: 10_000, maxPaymentUsdc: 25, depositAllowlist: [] };
}
export function checkBeforeSigning(p: PaymentView, payer: string, passphrase: string, minRemainingSec: number): void {
  if (!p.xdrToSign || !p.terms || !p.usdcAmount) throw new Error('This payment can no longer be signed.');
  if (p.terms.network !== 'testnet' || p.terms.usdcIssuer !== PINNED_USDC_ISSUER || passphrase !== 'Test SDF Network ; September 2015') throw new Error('Not signed: this payment is not on the Stellar testnet with the expected USDC.');
  const terms: OrderTerms = { depositAddress: p.terms.depositAddress, memo: p.terms.memo, settlementAmount: p.usdcAmount, expiresAt: p.terms.expiresAt };
  try { validateUnsignedOrderTx(p.xdrToSign, terms, ctxFor(p, payer, passphrase, minRemainingSec)); }
  catch (e) { throw new Error(e instanceof TxValidationError ? `Not signed: ${e.message}` : 'Not signed: the transaction could not be verified'); }
}
export function checkSigned(p: PaymentView, signedXdr: string, payer: string, passphrase: string): void {
  const terms: OrderTerms = { depositAddress: p.terms!.depositAddress, memo: p.terms!.memo, settlementAmount: p.usdcAmount!, expiresAt: p.terms!.expiresAt };
  const unsignedHash = hashOfXdr(p.xdrToSign!, passphrase);
  try { validateSignedTx(signedXdr, terms, ctxFor(p, payer, passphrase, 8), unsignedHash); }
  catch (e) { throw new Error(e instanceof TxValidationError ? `The signed transaction was rejected: ${e.message}` : 'The signed transaction could not be verified'); }
}
