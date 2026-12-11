import BigNumber from 'bignumber.js';
import { rate } from './adapters/index.js';
import { RateUnavailableError, type RateQuote } from './adapters/rate/RateProvider.js';
import {
  ASSET_CODE, ASSET_ISSUER_PUBLIC, IS_MAINNET, PRICE_GUARD, PRICE_GUARD_ASSET_ISSUERS, PROVIDERS, REFLECTOR_CEXDEX_CONTRACT, REFLECTOR_FX_CONTRACT,
  REFLECTOR_DEADLINE_MS, REFLECTOR_RPC_URL, REFLECTOR_TIMEOUT_MS,
} from './config.js';
import { log } from './logger.js';
import { currentPolicy } from './priceGuardConfig.js';
import { type GuardVerdict } from './reflector/guard.js';
import { ReflectorReader, sorobanSimulate } from './reflector/reader.js';
import { type GuardAssessment, PriceGuard } from './reflector/service.js';

// ─── Pricing entry points ──────────────────────────────────────────────────────────
// EXECUTABLE price = `rate` (the anchor's own provider). The price guard annotates/gates the CREATION of a
// new order using an independent reference; it never supplies, substitutes or falls back to a price.

BigNumber.config({ ROUNDING_MODE: BigNumber.ROUND_HALF_UP });

/** Does the Circle-USDC reference describe this anchor's asset? Fixed-price custom tokens and unrelated assets: no. */
export function guardApplies(): boolean {
  if (PROVIDERS.fee === 'mock-fixed') return false;           // a founder-set fixed price has no market to verify against
  if (ASSET_CODE !== 'USDC') return false;
  return PRICE_GUARD_ASSET_ISSUERS.has(ASSET_ISSUER_PUBLIC) || !IS_MAINNET;   // testnet anchors: mainnet reference, labelled
}

function buildReader(): ReflectorReader | null {
  // Always built (cheap, lazy): the mode is runtime-configurable, so 'off' at boot must not make a later switch impossible.
  try {
    return new ReflectorReader({
      simulate: sorobanSimulate(REFLECTOR_RPC_URL, REFLECTOR_TIMEOUT_MS),
      deadlineMs: REFLECTOR_DEADLINE_MS,
      ...(REFLECTOR_FX_CONTRACT ? { fx: REFLECTOR_FX_CONTRACT } : {}),
      ...(REFLECTOR_CEXDEX_CONTRACT ? { cexdex: REFLECTOR_CEXDEX_CONTRACT } : {}),
    });
  } catch (e) {
    log.error('price_guard: reflector reader disabled', { error: (e as Error).message });   // e.g. a non-https RPC URL
    return null;
  }
}

let lastDegradedLog = 0;
const reader = buildReader();
export const priceGuard = new PriceGuard({
  policy: currentPolicy,
  reader,
  applicable: guardApplies,
  anchorNetwork: IS_MAINNET ? 'mainnet' : 'testnet',
  onVerdict: (v: GuardVerdict, primary: RateQuote) => {
    const base = { status: v.status, mode: v.mode, blocked: v.blocked, deviationBps: v.deviationBps, depegBps: v.depegBps, referenceAgeSec: v.referenceAgeSec, rateSource: primary.source, reasons: v.reasons.map((r) => r.code) };
    if (v.status === 'warn' || v.status === 'block') log.warn('price_guard', base);
    else if (v.status === 'degraded' && Date.now() - lastDegradedLog > 60_000) { lastDegradedLog = Date.now(); log.info('price_guard degraded (proceeding)', base); }
  },
});

/** Plain decimals only: BigNumber also accepts "1e400", hex and "Infinity", none of which is a legitimate amount or rate. */
const PLAIN_DECIMAL = /^\d{1,15}(\.\d{1,18})?$/;
export const isPlainDecimal = (s: unknown): s is string => typeof s === 'string' && PLAIN_DECIMAL.test(s);

/** Fixed-precision INR for a USDC amount: exact decimal arithmetic, rounded half-up to paise. null if either input isn't a plain positive decimal. */
export function inrFor(usdcAmount: string, inrPerUsdc: string): string | null {
  if (!isPlainDecimal(usdcAmount) || !isPlainDecimal(inrPerUsdc)) return null;
  const a = new BigNumber(usdcAmount), r = new BigNumber(inrPerUsdc);
  if (a.lt(0) || r.lte(0)) return null;
  return a.times(r).decimalPlaces(2, BigNumber.ROUND_HALF_UP).toFixed(2);
}

/** What an order/quote records about the independent reference at the moment its rate was locked (audit only). */
export interface PriceAudit { referenceInrPerUsdc: string | null; referenceAsOf: string | null; deviationBps: number | null; guardStatus: string; guardMode: string }
export const auditOf = (a: GuardAssessment): PriceAudit => ({
  referenceInrPerUsdc: a.reference?.inrPerUsdc ?? null, referenceAsOf: a.reference?.asOf ?? null,
  deviationBps: a.verdict.deviationBps, guardStatus: a.verdict.status, guardMode: a.verdict.mode,
});

export type NewOrderPricing =
  | { kind: 'ok'; inrAmount: string; inrPerUsdc: string; rateSource: string; assessment: GuardAssessment }
  | { kind: 'unavailable'; message: string }
  | { kind: 'blocked'; assessment: GuardAssessment };

/** Injectable for tests; the default instance below is built from config. */
export function createPricing(deps: { rate: { quote(): Promise<RateQuote> }; guard: { assess(primary: RateQuote): Promise<GuardAssessment> } }) {
  return {
    /** The quote plus its (never-throwing) assessment. Throws only `RateUnavailableError` from the anchor's OWN provider. */
    async quoteWithAssessment(): Promise<{ quote: RateQuote; assessment: GuardAssessment }> {
      const quote = await deps.rate.quote();
      return { quote, assessment: await deps.guard.assess(quote) };
    },

    /**
     * Price a NEW order. Call this ONLY when an order is actually about to be minted; an existing locked order
     * never needs it, so neither a feed outage nor the guard can affect a transaction already in progress.
     */
    async priceNewOrder(usdcAmount: string): Promise<NewOrderPricing> {
      let quote: RateQuote;
      try { quote = await deps.rate.quote(); }
      catch (e) {
        if (e instanceof RateUnavailableError) return { kind: 'unavailable', message: e.message };
        throw e;
      }
      const inrAmount = inrFor(usdcAmount, quote.inrPerUsdc);
      if (inrAmount === null) return { kind: 'unavailable', message: 'invalid amount or rate' };
      const assessment = await deps.guard.assess(quote);
      if (assessment.verdict.blocked) return { kind: 'blocked', assessment };
      return { kind: 'ok', inrAmount, inrPerUsdc: String(quote.inrPerUsdc), rateSource: quote.source, assessment };
    },
  };
}

const pricing = createPricing({ rate, guard: priceGuard });
export const quoteWithAssessment = pricing.quoteWithAssessment;
export const priceNewOrder = pricing.priceNewOrder;

/**
 * Warm the reference cache at boot (fire-and-forget, never throws) so the first new order doesn't pay the cold-start
 * cost. Explicit, not an import side effect: tests import this module without wanting network calls.
 */
export function warmPriceGuard(): void {
  if (reader && guardApplies() && currentPolicy().mode !== 'off') void reader.inrPerUsdc().then((r) => log.info('price_guard warm-up', { ok: r.ok, ...(r.ok ? { inrPerUsdc: r.price.inrPerUsdc, ageSeconds: r.price.ageSeconds } : { reason: r.reason }) }));
}
