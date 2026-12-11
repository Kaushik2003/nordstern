import BigNumber from 'bignumber.js';
import { pool } from './db.js';
import { rankRoutes, type RankedRoute } from './routing.js';
import { QUOTE_TTL_SECONDS } from './config.js';
import { safeFetch } from './security.js';
import { extractRateMeta, type RateMeta } from './rateMeta.js';

// ─── /v1 quotes ─────────────────────────────────────────────────────────────────
// Differences from the legacy quote.ts (which stays untouched for existing callers):
//   • all money is decimal-string maths (bignumber.js) — never JS floats
//   • buy AND sell, issuer-qualified assets, ranked list (not just the single best route)
//   • rate comes from each anchor's OWN rate endpoint (what that anchor will actually use),
//     and an anchor that can't supply one is REPORTED as unavailable (never priced with a default)
//   • every quote is INDICATIVE (binding: false) — the anchor's SEP-24 interactive page is
//     the source of truth for the final price. Never present these as guaranteed.

BigNumber.config({ DECIMAL_PLACES: 18, ROUNDING_MODE: BigNumber.ROUND_DOWN });

export const ASSET_DP = 7; // Stellar's precision
export const FIAT_DP = 2;
const MAX_QUOTES = 5;

export type Side = 'buy' | 'sell';
export interface FiatRef { kind: 'fiat'; code: string }
export interface StellarAssetRef { kind: 'stellar'; code: string; issuer?: string }
export interface Leg { asset: FiatRef | StellarAssetRef; amount: string }

export interface QuoteV1 {
  id: string;
  side: Side;
  anchorId: string;
  anchorName: string;
  binding: false;
  pay: Leg;
  receive: Leg;
  fee: Leg;
  /** `reference`/`guard` are ADVISORY, anchor-reported price-oracle metadata (validated by the aggregator, never used to price). */
  rate: { inrPerUnit: string; source: string } & RateMeta;
  /** Asset-unit bounds this anchor accepts; `source:'unknown'` when not declared. */
  limits: Limits;
  settlementEstimateMinutes: number;
  expiresAt: string;
  rank: number;
  score: number;
}

/** Asset-unit bounds. `unknown` = neither the anchor nor its registration declared any: NOT "unlimited". */
export interface Limits { min: string | null; max: string | null; source: 'anchor' | 'registry' | 'unknown' }

export class QuoteError extends Error {
  constructor(public code: 'no_eligible_anchor' | 'amount_out_of_limits' | 'rate_unavailable', message: string, public details?: unknown) { super(message); }
}

const num = (v: unknown): BigNumber | null => {
  if (v === null || v === undefined || v === '') return null;
  const b = new BigNumber(String(v));
  return b.isFinite() && b.gte(0) ? b : null;
};

/** Anchor's live limits win (they are what its SEP-24 gate enforces); else the registration's; else unknown. */
export function resolveLimits(live: { min?: unknown; max?: unknown } | null, registry: Record<string, unknown>): Limits {
  const pick = (min: unknown, max: unknown, source: 'anchor' | 'registry'): Limits | null => {
    const lo = num(min), hi = num(max);
    return lo || hi ? { min: lo?.toFixed() ?? null, max: hi?.toFixed() ?? null, source } : null;
  };
  return pick(live?.min, live?.max, 'anchor') ?? pick(registry.min_amount, registry.max_amount, 'registry')
    ?? { min: null, max: null, source: 'unknown' };
}

/** Known bounds are enforced; a missing bound is simply not checked (and `source` says how much we know). */
export function withinLimits(assetAmount: BigNumber, l: Limits): boolean {
  if (l.min !== null && assetAmount.lt(l.min)) return false;
  if (l.max !== null && assetAmount.gt(l.max)) return false;
  return true;
}

export interface QuoteMath { fiat: BigNumber; asset: BigNumber; feeAsset: BigNumber; }

/**
 * Buy: user pays `fiat` INR, receives asset.  gross = fiat/rate; fee (asset units) =
 * fixed + gross*percent, rounded UP (never under-state a fee); receive = gross - fee.
 */
export function computeBuy(fiat: BigNumber, inrPerUnit: BigNumber, fixed: BigNumber, percent: BigNumber): QuoteMath | null {
  const gross = fiat.dividedBy(inrPerUnit).decimalPlaces(ASSET_DP, BigNumber.ROUND_DOWN);
  const feeAsset = fixed.plus(gross.times(percent)).decimalPlaces(ASSET_DP, BigNumber.ROUND_UP);
  const net = gross.minus(feeAsset);
  if (!net.isFinite() || net.lte(0)) return null;
  return { fiat, asset: net, feeAsset };
}

/**
 * Sell: user sends `asset`, receives INR.  fee (asset units) = fixed + asset*percent
 * (rounded UP); receive = (asset - fee) * rate, rounded DOWN to paise.
 */
export function computeSell(asset: BigNumber, inrPerUnit: BigNumber, fixed: BigNumber, percent: BigNumber): QuoteMath | null {
  const feeAsset = fixed.plus(asset.times(percent)).decimalPlaces(ASSET_DP, BigNumber.ROUND_UP);
  const net = asset.minus(feeAsset);
  if (!net.isFinite() || net.lte(0)) return null;
  const fiat = net.times(inrPerUnit).decimalPlaces(FIAT_DP, BigNumber.ROUND_DOWN);
  if (fiat.lte(0)) return null;
  return { fiat, asset, feeAsset };
}

// ── Anchor's own rate ───────────────────────────────────────────────────────────
// The anchor business-server exposes the rate it prices with at GET /api/quote (walletApi.ts) →
// { inrPerUnit: "88.52", source }. There is NO aggregator-side default: unreachable / garbage / non-positive means the
// anchor's price is UNAVAILABLE and it is reported as such (a quote built from an invented rate would be worse than none).
export type AnchorRate =
  | { ok: true; rate: BigNumber; source: string; limits: Limits; meta: RateMeta }
  | { ok: false; reason: 'unreachable' | 'invalid_response' | 'price_check_pause' };

export async function anchorRate(r: RankedRoute): Promise<AnchorRate> {
  let body: { inrPerUnit?: unknown; source?: unknown; minAmount?: unknown; maxAmount?: unknown; stale?: unknown };
  try {
    const res = await safeFetch(`${r.apiUrl}/api/quote`, { headers: { Accept: 'application/json' } }, { anchorId: r.anchorId, timeoutMs: 3000 });
    if (!res.ok) return { ok: false, reason: 'unreachable' };
    body = (await res.json()) as typeof body;
  } catch { return { ok: false, reason: 'unreachable' }; }
  const rate = new BigNumber(String(body.inrPerUnit));
  if (!rate.isFinite() || rate.lte(0)) return { ok: false, reason: 'invalid_response' };
  const meta = extractRateMeta(body);
  // The anchor is refusing NEW orders at this price (its guard is enforcing and blocking): don't offer its quote.
  if (meta.guard?.blocked) return { ok: false, reason: 'price_check_pause' };
  return { ok: true, rate, source: `anchor:${String(body.source ?? 'rate').slice(0, 40)}`, meta,
    limits: resolveLimits({ min: body.minAmount, max: body.maxAmount }, r.registryLimits) };
}

/** An anchor that was a candidate but could not be priced right now. */
export interface UnavailableAnchor { anchorId: string; anchorName: string; reason: 'rate_unavailable' | 'price_check_pause' }
const whyUnavailable = (v: AnchorRate): UnavailableAnchor['reason'] => (!v.ok && v.reason === 'price_check_pause' ? 'price_check_pause' : 'rate_unavailable');

export interface QuoteRequest {
  side: Side;
  /** buy → amount of FIAT to pay; sell → amount of ASSET to send. Decimal string. */
  amount: string;
  fiat: string;
  asset: { code: string; issuer?: string };
  rail: string;
  region?: string;
}

const fiatLeg = (code: string, a: BigNumber): Leg => ({ asset: { kind: 'fiat', code }, amount: a.toFixed(FIAT_DP) });
const assetLeg = (asset: { code: string; issuer?: string }, a: BigNumber): Leg => ({
  asset: { kind: 'stellar', code: asset.code, ...(asset.issuer ? { issuer: asset.issuer } : {}) },
  amount: a.toFixed(ASSET_DP),
});

const PROBE_AMOUNT = 1e-7;   // "any anchor at all": used only to enumerate candidates before their own rates are known
const MAX_PROBED = 10;

export async function createQuotesV1(req: QuoteRequest): Promise<{ quotes: QuoteV1[]; unavailable: UnavailableAnchor[] }> {
  const amount = new BigNumber(req.amount);
  const cache = new Map<string, AnchorRate>();
  const rateOf = async (r: RankedRoute) => { let v = cache.get(r.anchorId); if (!v) { v = await anchorRate(r); cache.set(r.anchorId, v); } return v; };

  // Eligibility/liquidity needs the amount in ASSET units. For a sell that IS the amount. For a buy it depends on each
  // anchor's own rate, so enumerate candidates first, price them, then re-rank with an estimate derived from REAL anchor
  // rates (the cheapest rate gives the largest asset amount: the conservative figure for the capacity check).
  let routes: RankedRoute[];
  if (req.side === 'sell') {
    routes = (await rankRoutes(amount.toNumber(), req.fiat, req.asset.code, req.rail, req.region, req.asset.issuer)).slice(0, MAX_QUOTES);
  } else {
    const probe = (await rankRoutes(PROBE_AMOUNT, req.fiat, req.asset.code, req.rail, req.region, req.asset.issuer)).slice(0, MAX_PROBED);
    const priced = (await Promise.all(probe.map(async (r) => ({ r, v: await rateOf(r) })))).flatMap((x) => (x.v.ok ? [x.v.rate] : []));
    if (priced.length === 0) {
      throw new QuoteError('rate_unavailable', 'No eligible anchor could supply a rate right now',
        (await Promise.all(probe.map(async (r) => ({ anchorId: r.anchorId, anchorName: r.name, reason: whyUnavailable(await rateOf(r)) })))));
    }
    const estimate = amount.dividedBy(BigNumber.min(...priced)).toNumber();
    routes = (await rankRoutes(estimate, req.fiat, req.asset.code, req.rail, req.region, req.asset.issuer)).slice(0, MAX_QUOTES);
  }

  const all = await Promise.all(routes.map(async (r) => ({ r, v: await rateOf(r) })));
  const unavailable: UnavailableAnchor[] = all.filter((x) => !x.v.ok).map((x) => ({ anchorId: x.r.anchorId, anchorName: x.r.name, reason: whyUnavailable(x.v) }));
  const rated = all.flatMap((x) => (x.v.ok ? [{ r: x.r, rate: x.v.rate, source: x.v.source, limits: x.v.limits, meta: x.v.meta }] : []));
  if (rated.length === 0) throw new QuoteError('rate_unavailable', 'No eligible anchor could supply a rate right now', unavailable);
  const expiresAt = new Date(Date.now() + QUOTE_TTL_SECONDS * 1000);

  const built: Array<{ route: RankedRoute; math: QuoteMath; rate: BigNumber; source: string; limits: Limits; meta: RateMeta }> = [];
  const outOfLimits: Array<{ anchorId: string; limits: Limits }> = [];
  for (const { r, rate, source, limits, meta } of rated) {
    const fixed = new BigNumber(r.feeFixed);
    const percent = new BigNumber(r.feePercent);
    const math = req.side === 'buy' ? computeBuy(amount, rate, fixed, percent) : computeSell(amount, rate, fixed, percent);
    if (!math) continue;
    // Limits are in asset units and apply to the SEP-24 asset amount: what the user receives
    // (buy, net) or sends (sell) — the same quantity the anchor's interactive gate checks.
    if (!withinLimits(math.asset, limits)) { outOfLimits.push({ anchorId: r.anchorId, limits }); continue; }
    built.push({ route: r, math, rate, source, limits, meta });
  }
  if (built.length === 0) {
    if (outOfLimits.length > 0) throw new QuoteError('amount_out_of_limits', 'The amount is outside the limits of every eligible anchor', outOfLimits);
    throw new QuoteError('no_eligible_anchor', 'No eligible anchors support the requested asset, rail, region, or amount');
  }

  // Rank by what the user actually gets (more asset on buy, more INR on sell); ties → router score.
  built.sort((a, b) => {
    const diff = (req.side === 'buy' ? b.math.asset.comparedTo(a.math.asset) : b.math.fiat.comparedTo(a.math.fiat)) ?? 0;
    return diff !== 0 ? diff : b.route.score - a.route.score;
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out: QuoteV1[] = [];
    for (const [i, b] of built.entries()) {
      const feeFiat = b.math.feeAsset.times(b.rate).decimalPlaces(4, BigNumber.ROUND_UP);
      const { rows } = await client.query(
        `INSERT INTO aggregator.quotes
           (fiat_amount, fiat_currency, dest_asset, payment_rail, fx_rate, estimated_fees, settlement_est_mins,
            anchor_id, expires_at, side, dest_asset_issuer, asset_amount, fee_asset, rate_source, limit_min, limit_max, limit_source, rate_meta)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
        [b.math.fiat.toFixed(4), req.fiat, req.asset.code, req.rail, b.rate.decimalPlaces(6).toFixed(6), feeFiat.toFixed(4),
         b.route.settlementMins, b.route.anchorId, expiresAt, req.side, req.asset.issuer ?? null,
         b.math.asset.toFixed(ASSET_DP), b.math.feeAsset.toFixed(ASSET_DP), b.source,
         b.limits.min, b.limits.max, b.limits.source, Object.keys(b.meta).length ? JSON.stringify(b.meta) : null],
      );
      await client.query(
        `INSERT INTO aggregator.routing_decisions (quote_id, preferred_anchor_id, scores, reason) VALUES ($1,$2,$3,$4)`,
        [rows[0].id, b.route.anchorId, { score: b.route.score, breakdown: b.route.breakdown }, b.route.reasoning],
      );
      const fiat = fiatLeg(req.fiat, b.math.fiat);
      const asset = assetLeg(req.asset, b.math.asset);
      out.push({
        id: rows[0].id,
        side: req.side,
        anchorId: b.route.anchorId,
        anchorName: b.route.name,
        binding: false,
        pay: req.side === 'buy' ? fiat : asset,
        receive: req.side === 'buy' ? asset : fiat,
        fee: assetLeg(req.asset, b.math.feeAsset),
        rate: { inrPerUnit: b.rate.decimalPlaces(6).toFixed(), source: b.source, ...b.meta },
        limits: b.limits,
        settlementEstimateMinutes: b.route.settlementMins,
        expiresAt: expiresAt.toISOString(),
        rank: i + 1,
        score: b.route.score,
      });
    }
    await client.query('COMMIT');
    return { quotes: out, unavailable };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Normalize a stored /v1 quote row. Returns null for rows created by the legacy /quote API
 * (they never stored the asset leg or fee, so they can't be expressed in the v1 shape).
 * `row.anchor_name` is expected from the caller's JOIN.
 */
export function quoteRowToV1(row: Record<string, any>): (Omit<QuoteV1, 'rank' | 'score'> & { expired: boolean }) | null {
  if (row.asset_amount == null || row.fee_asset == null) return null;
  const side: Side = row.side === 'sell' ? 'sell' : 'buy';
  const asset = { code: String(row.dest_asset), issuer: row.dest_asset_issuer ?? undefined };
  const fiat = fiatLeg(String(row.fiat_currency), new BigNumber(row.fiat_amount));
  const assetAmt = assetLeg(asset, new BigNumber(row.asset_amount));
  const expiresAt = new Date(row.expires_at);
  return {
    id: row.id,
    side,
    anchorId: row.anchor_id,
    anchorName: String(row.anchor_name ?? ''),
    binding: false,
    pay: side === 'buy' ? fiat : assetAmt,
    receive: side === 'buy' ? assetAmt : fiat,
    fee: assetLeg(asset, new BigNumber(row.fee_asset)),
    rate: { inrPerUnit: new BigNumber(row.fx_rate).toFixed(), source: row.rate_source ?? 'unknown', ...extractRateMeta(row.rate_meta) },
    limits: { min: row.limit_min != null ? new BigNumber(row.limit_min).toFixed() : null, max: row.limit_max != null ? new BigNumber(row.limit_max).toFixed() : null, source: row.limit_source ?? 'unknown' },
    settlementEstimateMinutes: Number(row.settlement_est_mins),
    expiresAt: expiresAt.toISOString(),
    expired: expiresAt.getTime() < Date.now(),
  };
}
