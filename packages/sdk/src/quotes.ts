import BigNumber from 'bignumber.js';
import { z } from 'zod';
import { type FiatAsset, type IssuedAsset, assetEquals, fiatAsset, stellarAsset } from './assets.js';
import { type Limits, limitsSchema } from './anchors.js';
import { type ClientContext, assertNetwork, parseWire } from './context.js';
import { InvalidParameterError, InvalidResponseError } from './errors.js';
import { type Money, money, parseAmount } from './money.js';

// ─── Requests ──────────────────────────────────────────────────────────────────
/**
 * Direction is explicit in the shape, so an amount can never be read in the wrong unit:
 *  - buy:  you PAY fiat, you RECEIVE `asset`
 *  - sell: you SEND `asset`, you RECEIVE fiat
 */
export type QuoteRequest =
  | { side: 'buy'; pay: Money; asset: IssuedAsset; rail: string; region?: string; signal?: AbortSignal }
  | { side: 'sell'; send: Money; fiat: FiatAsset; rail: string; region?: string; signal?: AbortSignal };

/**
 * A price from one anchor. ALWAYS indicative: the anchor's own SEP-24 interactive step decides
 * the final price, so never present this to a user as a guarantee.
 */
/**
 * Independent market data an anchor reports alongside its own rate (e.g. from the Reflector oracle). READ-ONLY CONTEXT:
 * it is not the price you will get, it is reported by the anchor (relayed via the aggregator, which re-validates the
 * shape but cannot vouch for the content), and the SDK never prices or ranks from it.
 */
export interface QuoteReference {
  source: 'reflector'; role: 'reference_only'; referenceNetwork: 'mainnet' | 'testnet'; anchorNetwork: 'mainnet' | 'testnet';
  inrPerUsdc: string; asOf: Date; ageSeconds: number;
}
/** How the anchor's own rate compared with the reference when it was quoted. `blocked` quotes are never returned. */
export interface QuoteGuard {
  status: 'ok' | 'warn' | 'block' | 'degraded' | 'off' | 'not_applicable';
  mode: 'off' | 'advisory' | 'enforce'; blocked: boolean; deviationBps: number | null; depegBps: number | null; reasons: string[];
}
/** An eligible anchor that could not be quoted right now (it is reported, never silently dropped). */
export interface UnavailableAnchor { anchorId: string; anchorName: string; reason: 'rate_unavailable' | 'price_check_pause' }
export interface QuoteComparison { quotes: Quote[]; unavailable: UnavailableAnchor[] }

export interface Quote {
  id: string;
  side: 'buy' | 'sell';
  anchorId: string;
  anchorName: string;
  indicative: true;
  pay: Money;
  receive: Money;
  /** Anchor fee, in the Stellar asset. Already deducted from `receive`. */
  fee: Money;
  /** `reference`/`guard` are ADVISORY, anchor-reported price-oracle metadata (see `QuoteReference`); they never affect pricing or ranking. */
  rate: { inrPerUnit: string; source: string; reference?: QuoteReference; guard?: QuoteGuard };
  limits: Limits;
  settlementEstimateMinutes: number;
  expiresAt: Date;
  /** 1 = best, assigned by the SDK (not trusted from the server). */
  rank: number;
}

// ─── Wire schema ───────────────────────────────────────────────────────────────
const wireAsset = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fiat'), code: z.string().regex(/^[A-Z]{3}$/) }),
  z.object({ kind: z.literal('stellar'), code: z.string().regex(/^[A-Za-z0-9]{1,12}$/), issuer: z.string().regex(/^G[A-Z2-7]{55}$/).optional() }),
]);
const wireLeg = z.object({ asset: wireAsset, amount: z.string().regex(/^\d{1,18}(\.\d{1,7})?$/) });
const wireQuote = z.object({
  id: z.string().uuid(),
  side: z.enum(['buy', 'sell']),
  anchorId: z.string().regex(/^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/),
  anchorName: z.string().max(100),
  binding: z.literal(false), // the day a binding quote exists, this is a deliberate SDK change
  pay: wireLeg, receive: wireLeg, fee: wireLeg,
  rate: z.object({ inrPerUnit: z.string().regex(/^\d{1,12}(\.\d{1,6})?$/), source: z.string().max(60), reference: z.unknown().optional(), guard: z.unknown().optional() }),
  limits: limitsSchema,
  settlementEstimateMinutes: z.number().int().min(0).max(1_000_000),
  expiresAt: z.string().datetime(),
  rank: z.number().int().optional(),
}).passthrough();
const NETWORK = z.enum(['testnet', 'mainnet']);
const wireReference = z.object({
  source: z.literal('reflector'), role: z.literal('reference_only'), referenceNetwork: NETWORK, anchorNetwork: NETWORK,
  inrPerUsdc: z.string().regex(/^\d{1,9}(\.\d{1,8})?$/), asOf: z.string().datetime(), ageSeconds: z.number().int().min(0).max(31_536_000),
});
const wireGuard = z.object({
  status: z.enum(['ok', 'warn', 'block', 'degraded', 'off', 'not_applicable']), mode: z.enum(['off', 'advisory', 'enforce']), blocked: z.boolean(),
  deviationBps: z.number().min(0).max(1_000_000).nullable(), depegBps: z.number().min(0).max(1_000_000).nullable(),
  reasons: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(10),
}).refine((g) => !g.blocked || (g.mode === 'enforce' && g.status === 'block'), 'inconsistent blocked claim');
const wireUnavailable = z.array(z.object({
  anchorId: z.string().regex(/^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/), anchorName: z.string().max(100), reason: z.enum(['rate_unavailable', 'price_check_pause']),
})).max(20);
const responseSchema = z.object({ network: NETWORK, quotes: z.array(wireQuote).max(20), unavailable: z.unknown().optional() }).passthrough();

type WireLeg = z.output<typeof wireLeg>;
const legToMoney = (l: WireLeg): Money => {
  try {
    const asset = l.asset.kind === 'fiat' ? fiatAsset(l.asset.code)
      : l.asset.issuer ? stellarAsset(l.asset.code, l.asset.issuer)
        : (() => { throw new Error('missing issuer'); })(); // identity is never guessed
    return money(asset, l.amount, { allowZero: true });
  } catch (cause) {
    throw new InvalidResponseError('Quote contains an unknown or malformed asset or amount', { cause });   // a bad ANSWER, not a bad request
  }
};

/** Advisory metadata that fails validation is DROPPED (the quote itself is unaffected); it is never trusted or forwarded raw. */
function toRate(r: z.output<typeof wireQuote>['rate']): Quote['rate'] {
  const ref = wireReference.safeParse(r.reference), guard = wireGuard.safeParse(r.guard);
  return {
    inrPerUnit: r.inrPerUnit, source: r.source,
    ...(ref.success ? { reference: { ...ref.data, asOf: new Date(ref.data.asOf) } } : {}),
    ...(guard.success ? { guard: { ...guard.data, reasons: [...guard.data.reasons] } } : {}),
  };
}

// ─── Pure logic (exported for tests) ───────────────────────────────────────────
const bn = (s: string) => new BigNumber(s);

/**
 * The displayed numbers must be arithmetically consistent, so a buggy or hostile server cannot
 * show a user a "receive" that the rate/fee don't support. Server maths floors the gross asset
 * (buy, 7dp) or the fiat (sell, 2dp), so the true value may exceed the stated one by LESS than one unit.
 */
export function assertArithmetic(q: Pick<Quote, 'side' | 'pay' | 'receive' | 'fee' | 'rate'>): void {
  const rate = bn(q.rate.inrPerUnit);
  const bad = () => new InvalidResponseError('Quote arithmetic is inconsistent (rate/fee/amounts do not add up)');
  if (!rate.isFinite() || rate.lte(0)) throw bad();
  if (q.side === 'buy') {
    const gross = bn(q.receive.amount).plus(q.fee.amount);
    const exact = bn(q.pay.amount).dividedBy(rate);
    const gap = exact.minus(gross);
    if (gap.lt(0) || gap.gte('0.0000001')) throw bad();
  } else {
    const exact = bn(q.pay.amount).minus(q.fee.amount).times(rate);
    const gap = exact.minus(q.receive.amount);
    if (gap.lt(0) || gap.gte('0.01')) throw bad();
  }
}

/**
 * Best first. Order of preference:
 *  1. more `receive` (it is already NET of the anchor fee, so fees are accounted for; same asset
 *     across quotes — enforced earlier — so amounts are directly comparable, for buy AND sell)
 *  2. known limits over unknown (a known-in-range amount is more likely to complete)
 *  3. lower fee
 *  4. the aggregator's own rank, then id (deterministic).
 * Unknown limits never change the price ordering; callers who need certainty can pass
 * `requireKnownLimits`. Indicative pricing is why expired quotes are dropped before ranking.
 */
export function rankQuotes<T extends Omit<Quote, 'rank'> & { serverRank?: number }>(quotes: T[]): Array<T & { rank: number }> {
  const sorted = [...quotes].sort((a, b) =>
    (bn(b.receive.amount).comparedTo(a.receive.amount) ?? 0)
    || (Number(b.limits.source !== 'unknown') - Number(a.limits.source !== 'unknown'))
    || (bn(a.fee.amount).comparedTo(b.fee.amount) ?? 0)
    || ((a.serverRank ?? Infinity) - (b.serverRank ?? Infinity))
    || a.id.localeCompare(b.id));
  return sorted.map((q, i) => ({ ...q, rank: i + 1 }));
}

const RAIL = /^[A-Za-z0-9_-]{1,50}$/;

export interface CompareOptions { requireKnownLimits?: boolean }

export class QuotesResource {
  constructor(private readonly ctx: ClientContext) {}

  /**
   * Indicative quotes from every eligible anchor, ranked best-first by what the user receives.
   * Returns `[]` only if every quote had already expired; "nothing eligible" and "amount out of
   * limits" are thrown as `NoEligibleAnchorError` / `AmountOutOfLimitsError`.
   */
  async compare(req: QuoteRequest, opts: CompareOptions = {}): Promise<Quote[]> {
    return (await this.compareDetailed(req, opts)).quotes;
  }

  /**
   * Like `compare`, plus the eligible anchors that could NOT be quoted (rate feed down, or the anchor is pausing new
   * orders for a price check). `unavailable` is advisory transparency: "not listed" is never a verdict on an anchor.
   */
  async compareDetailed(req: QuoteRequest, opts: CompareOptions = {}): Promise<QuoteComparison> {
    if (!RAIL.test(req.rail)) throw new InvalidParameterError('Invalid rail');
    const path = '/v1/quotes';
    let body: Record<string, unknown>;
    let expected: { pay: Money; receiveAsset: IssuedAsset | FiatAsset };
    if (req.side === 'buy') {
      if (req.pay.asset.kind !== 'fiat') throw new InvalidParameterError('buy: `pay` must be a fiat amount');
      if (req.asset.kind !== 'stellar') throw new InvalidParameterError('buy: `asset` must be an issued Stellar asset (code + issuer)');
      const pay = money(req.pay.asset, req.pay.amount);
      body = { side: 'buy', amount: pay.amount, fiat: req.pay.asset.code, asset: { code: req.asset.code, issuer: req.asset.issuer }, rail: req.rail, region: req.region };
      expected = { pay, receiveAsset: req.asset };
    } else {
      if (req.send.asset.kind !== 'stellar') throw new InvalidParameterError('sell: `send` must be an issued Stellar asset amount (code + issuer)');
      if (req.fiat.kind !== 'fiat') throw new InvalidParameterError('sell: `fiat` must be a fiat asset');
      const send = money(req.send.asset, req.send.amount);
      body = { side: 'sell', amount: send.amount, fiat: req.fiat.code, asset: { code: req.send.asset.code, issuer: req.send.asset.issuer }, rail: req.rail, region: req.region };
      expected = { pay: send, receiveAsset: req.fiat };
    }

    const raw = await this.ctx.http.post<unknown>(path, { body, signal: req.signal, retry: 'safe' /* read-like: creates only a short-lived indicative quote */ });
    const res = parseWire(responseSchema, raw, { method: 'POST', path });
    assertNetwork(this.ctx.config.network, res.network, 'The aggregator', { method: 'POST', path });

    const now = this.ctx.now();
    const live: Array<Omit<Quote, 'rank'> & { serverRank?: number }> = [];
    const parsedUnavailable = wireUnavailable.safeParse(res.unavailable ?? []);
    const unavailable: UnavailableAnchor[] = parsedUnavailable.success ? [...parsedUnavailable.data] : [];
    for (const w of res.quotes) {
      const q = { ...this.toQuote(w), serverRank: w.rank };
      this.assertMatchesRequest(q, req.side, expected);
      assertArithmetic(q);
      // Defence in depth: the aggregator already leaves out an anchor that is refusing new orders; never offer one that slipped through.
      if (q.rate.guard?.blocked) { unavailable.push({ anchorId: q.anchorId, anchorName: q.anchorName, reason: 'price_check_pause' }); continue; }
      if (q.expiresAt.getTime() <= now) continue; // indicative AND stale: never offer it
      if (opts.requireKnownLimits && q.limits.source === 'unknown') continue;
      live.push(q);
    }
    return { quotes: rankQuotes(live).map(({ serverRank: _s, ...q }) => q), unavailable };
  }

  async get(id: string, opts: { signal?: AbortSignal } = {}): Promise<Omit<Quote, 'rank'> & { expired: boolean }> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new InvalidParameterError('Invalid quote id');
    const path = `/v1/quotes/${id}`;
    const raw = await this.ctx.http.get<unknown>(path, { signal: opts.signal });
    const w = parseWire(wireQuote.and(z.object({ network: z.enum(['testnet', 'mainnet']), expired: z.boolean() })), raw, { method: 'GET', path });
    assertNetwork(this.ctx.config.network, w.network, 'The aggregator', { method: 'GET', path });
    if (w.id !== id) throw new InvalidResponseError('Server answered for a different quote');
    const q = this.toQuote(w);
    assertArithmetic(q);
    return { ...q, expired: w.expired || q.expiresAt.getTime() <= this.ctx.now() };
  }

  private toQuote(w: z.output<typeof wireQuote>): Omit<Quote, 'rank'> {
    const pay = legToMoney(w.pay), receive = legToMoney(w.receive), fee = legToMoney(w.fee);
    return {
      id: w.id, side: w.side, anchorId: w.anchorId, anchorName: w.anchorName, indicative: true,
      pay, receive, fee, rate: toRate(w.rate), limits: w.limits,
      settlementEstimateMinutes: w.settlementEstimateMinutes, expiresAt: new Date(w.expiresAt),
    };
  }

  /** The answer must be for the question asked: same side, same asset identity (issuer!), same amount. */
  private assertMatchesRequest(q: Omit<Quote, 'rank'>, side: 'buy' | 'sell', e: { pay: Money; receiveAsset: IssuedAsset | FiatAsset }): void {
    const bad = (why: string) => new InvalidResponseError(`Quote does not match the request (${why})`);
    if (q.side !== side) throw bad('side');
    if (!assetEquals(q.pay.asset, e.pay.asset) || parseAmount(q.pay.amount, { allowZero: true }) !== parseAmount(e.pay.amount)) throw bad('pay');
    if (!assetEquals(q.receive.asset, e.receiveAsset)) throw bad('receive asset');
    const stellar = side === 'buy' ? e.receiveAsset : e.pay.asset;
    if (!assetEquals(q.fee.asset, stellar)) throw bad('fee asset');
  }
}
