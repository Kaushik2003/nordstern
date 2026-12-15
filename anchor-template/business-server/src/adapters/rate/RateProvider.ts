// ─── RateProvider seam ─────────────────────────────────────────────────────────
// Live FX for the INR ↔ USDC anchor, plus the network asset (XLM). We optimise for the
// three currencies every anchor uses through the demo: XLM, USD (≈ USDC), and INR.
// The default provider is a REAL feed (CoinGecko) — no mock, no hardcoded fallback.

export interface RateQuote {
  inrPerUsdc: string;  // INR to receive/deliver per 1 USDC (the settlement rate) — always present
  // Live market pairs (present when the real feed is used):
  usdInr?: string;     // 1 USD in INR
  xlmUsd?: string;     // 1 XLM in USD
  xlmInr?: string;     // 1 XLM in INR
  source: string;      // provider tag, e.g. 'coingecko'
  asOf: string;        // ISO timestamp of the quote
  /** True when this value is a last-known-good served because the feed is down (bounded; see serveStaleOrThrow). */
  stale?: boolean;
}

export interface RateProvider {
  quote(): Promise<RateQuote>;
}

/**
 * The feed is down and there is no recent-enough value. Callers must treat this as "pricing unavailable"
 * (refuse to START something new / retry later), never substitute a constant.
 */
export class RateUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = 'RateUnavailableError'; }
}

/** How long past a provider's own cache TTL a last-known-good value may still be served when refresh fails. */
export const RATE_MAX_STALE_MS = Number(process.env.RATE_MAX_STALE_MS ?? 900_000);   // 15 min

/**
 * There is NO hardcoded fallback rate. When a refresh fails we may serve the last REAL value, but only
 * for a bounded time past its TTL and flagged `stale: true`; beyond that the rate is unavailable.
 */
export function serveStaleOrThrow<T extends { at: number }>(
  last: T | null, now: number, ttlMs: number, cause: unknown, shape: (s: T) => RateQuote,
): RateQuote {
  if (last && now - last.at <= ttlMs + RATE_MAX_STALE_MS) {
    const q = shape(last);
    return { ...q, source: `${q.source} (stale)`, stale: true };
  }
  throw new RateUnavailableError(`live rate unavailable${last ? ' and the last value is too old' : ' and no cached value yet'}: ${(cause as Error)?.message ?? cause}`);
}
