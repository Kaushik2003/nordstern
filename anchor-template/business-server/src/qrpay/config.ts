import { Networks } from '@stellar/stellar-sdk';
import { HORIZON_URL, IS_MAINNET, NET_PASS } from '../config.js';

// ─── International QR payments: configuration (TESTNET ONLY) ─────────────────────────────────────────────────────────────
// This capability is deliberately fenced to Stellar testnet + the provider's SANDBOX. There is no flag that enables mainnet or a
// production provider host; going live is a separate, reviewed change.
const envNum = (k: string, d: number) => { const n = Number(process.env[k]); return process.env[k] && Number.isFinite(n) && n >= 0 ? n : d; };

export const TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';   // Circle's testnet USDC issuer
export const GAIAN_SANDBOX_HOST = 'sandbox.gaian.network';

export const qrpayConfig = () => ({
  provider: (process.env.QRPAY_PROVIDER || 'mock') as 'mock' | 'gaian',
  gaianBaseUrl: process.env.GAIAN_BASE_URL || `https://${GAIAN_SANDBOX_HOST}`,
  usdcIssuer: process.env.QRPAY_USDC_ISSUER || TESTNET_USDC_ISSUER,
  /** Seconds the customer needs to sign + submit: an order with less time left than this is refused. */
  minSigningSec: envNum('QRPAY_MIN_SIGNING_SEC', 45),
  /** At submit time, the minimum remaining seconds before the transaction's own maxTime. */
  minSubmitSec: envNum('QRPAY_MIN_SUBMIT_SEC', 10),
  maxFeeStroops: envNum('QRPAY_MAX_FEE_STROOPS', 10_000),
  maxPaymentUsdc: envNum('QRPAY_MAX_PAYMENT_USDC', 25),
  /** Optional pin of the provider's shared deposit address(es). If set, anything else is refused. */
  depositAllowlist: (process.env.QRPAY_DEPOSIT_ADDRESSES ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  /** Provider velocity limit is 4 orders / 60 s per user: we stay below it. */
  maxOrdersPerMinute: envNum('QRPAY_MAX_ORDERS_PER_MIN', 3),
  horizonUrl: HORIZON_URL,
  passphrase: NET_PASS,
});

/** Throws unless every guard of the testnet-only fence holds. Called whenever a provider or the service is constructed. */
export function assertTestnetOnly(c = qrpayConfig()): void {
  if (IS_MAINNET) throw new Error('QR payments are testnet-only: HORIZON_URL is not a testnet');
  if (c.passphrase !== Networks.TESTNET) throw new Error('QR payments are testnet-only: NETWORK_PASSPHRASE is not the Stellar testnet');
  if (!/^https:\/\/horizon-testnet\.stellar\.org\/?$/.test(c.horizonUrl)) throw new Error('QR payments are testnet-only: Horizon must be horizon-testnet.stellar.org');
  if (c.usdcIssuer !== TESTNET_USDC_ISSUER) throw new Error('QR payments are testnet-only: the USDC issuer must be the testnet issuer');
  if (c.provider === 'gaian' && new URL(c.gaianBaseUrl).host !== GAIAN_SANDBOX_HOST) throw new Error('QR payments are testnet-only: the Gaian base URL must be the sandbox');
}
