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
  rate: { inrPerUnit: string; source: string };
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
  rate: z.object({ inrPerUnit: z.string().regex(/^\d{1,12}(\.\d{1,6})?$/), source: z.string().max(60) }),
  limits: limitsSchema,
  settlementEstimateMinutes: z.number().int().min(0).max(1_000_000),
  expiresAt: z.string().datetime(),
  rank: z.number().int().optional(),
}).passthrough();
const responseSchema = z.object({ network: z.enum(['testnet', 'mainnet']), quotes: z.array(wireQuote).max(20) }).passthrough();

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
    for (const w of res.quotes) {
      const q = { ...this.toQuote(w), serverRank: w.rank };
      this.assertMatchesRequest(q, req.side, expected);
      assertArithmetic(q);
      if (q.expiresAt.getTime() <= now) continue; // indicative AND stale: never offer it
      if (opts.requireKnownLimits && q.limits.source === 'unknown') continue;
      live.push(q);
    }
    return rankQuotes(live).map(({ serverRank: _s, ...q }) => q);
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
      pay, receive, fee, rate: w.rate, limits: w.limits,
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
