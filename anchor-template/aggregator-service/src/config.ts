export const PORT = Number(process.env.PORT ?? 3005);
export const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://anchor:anchor@db:5432/anchordb';
export const QUOTE_TTL_SECONDS = Number(process.env.QUOTE_TTL_SECONDS ?? 300); // 5 mins
export const HEALTH_CHECK_INTERVAL_MS = Number(process.env.HEALTH_CHECK_INTERVAL_MS ?? 15000); // 15 seconds
export const FEE_REFRESH_INTERVAL_MS = Number(process.env.FEE_REFRESH_INTERVAL_MS ?? 60000); // 60 seconds
// NOTE: there is deliberately NO default INR/USDC rate here. Every quote is priced from the anchor's OWN rate endpoint;
// when an anchor can't supply one it is reported as unavailable, never priced with an invented number.

// ─── Network ────────────────────────────────────────────────────────────────────
// The network THIS aggregator serves. Same env var + values the control-plane and
// platform-api use (STELLAR_NETWORK=TESTNET|PUBLIC|MAINNET). An anchor registered for a
// different network is refused, so a testnet anchor can never be routed to on mainnet
// (or vice versa).
export type Network = 'testnet' | 'mainnet';
export const NETWORK: Network = /^(public|mainnet)$/i.test(process.env.STELLAR_NETWORK ?? '') ? 'mainnet' : 'testnet';
export const NETWORK_PASSPHRASES: Record<Network, string> = {
  testnet: 'Test SDF Network ; September 2015',
  mainnet: 'Public Global Stellar Network ; September 2015',
};

// ─── Registration auth ──────────────────────────────────────────────────────────
// Shared secret platform-api sends (x-service-secret) when registering an anchor. Unset →
// registration fails closed. On mainnet the server refuses to boot without a real secret.
export const AGGREGATOR_SERVICE_SECRET = process.env.AGGREGATOR_SERVICE_SECRET ?? '';
export const DEV_SECRET_DEFAULT = 'dev-aggregator-service-secret-change-me';

// ─── SSRF policy ────────────────────────────────────────────────────────────────
// Dev stacks run anchors on Docker DNS names / *.localhost / 127.0.0.1.sslip.io — all
// private. Allowing that is an explicit opt-in and is IGNORED on mainnet.
export const ALLOW_PRIVATE_ANCHOR_HOSTS =
  process.env.ALLOW_PRIVATE_ANCHOR_HOSTS === 'true' && NETWORK !== 'mainnet';

// ─── Public gateway (/v1) ───────────────────────────────────────────────────────
export const PUBLIC_CORS_ORIGINS = (process.env.PUBLIC_CORS_ORIGINS ?? '*')
  .split(',').map((s) => s.trim()).filter(Boolean);
export const RATE_LIMIT_PER_MIN = Number(process.env.RATE_LIMIT_PER_MIN ?? 120);
// Number of reverse-proxy hops to trust for client-IP (rate limiting). 0 = use socket IP.
export const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS ?? 0);

// ─── Quote currencies ───────────────────────────────────────────────────────────
// The rate engine prices against each anchor's INR-per-unit rate and rounds fiat to 2 decimals
// (FIAT_DP). Any other currency would be silently mis-priced, so /v1 quotes are INR-only until the
// engine models per-currency rates and ISO-4217 minor units.
export const SUPPORTED_FIAT = (process.env.SUPPORTED_FIAT ?? 'INR').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
