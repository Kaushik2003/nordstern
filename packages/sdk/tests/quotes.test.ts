import { describe, expect, it } from 'vitest';
import {
  AmountOutOfLimitsError, InvalidParameterError, InvalidResponseError, NetworkMismatchError, NoEligibleAnchorError, NATIVE, fiatAsset, money,
} from '../src/index.js';
import { assertArithmetic, rankQuotes } from '../src/quotes.js';
import { INR, ISSUER, NOW, OTHER_ISSUER, USDC, buyQuote, buyRequest, fiatLeg, json, mockClient, sellQuote, sellRequest, usdcLeg } from './_fixtures.js';

const ok = (quotes: unknown[], network = 'testnet') => json(200, { network, quotes });
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('quotes.compare — requests', () => {
  it('buy: pay is FIAT, asset must be issuer-qualified; sends exactly what was asked', async () => {
    const { ns, calls } = mockClient(() => ok([buyQuote()]));
    await ns.quotes.compare(buyRequest());
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ side: 'buy', amount: '1000', fiat: 'INR', asset: { code: 'USDC', issuer: ISSUER }, rail: 'UPI' });
    expect(calls[0]!.init.method).toBe('POST');
  });
  it('sell: send is the ASSET, fiat is the target', async () => {
    const { ns, calls } = mockClient(() => ok([sellQuote()]));
    await ns.quotes.compare(sellRequest());
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({ side: 'sell', amount: '10', fiat: 'INR', asset: { code: 'USDC', issuer: ISSUER } });
  });
  it('rejects direction/unit confusion and bad input before any network call', async () => {
    const { ns, calls } = mockClient(() => ok([]));
    const bad: unknown[] = [
      { side: 'buy', pay: money(USDC, '10'), asset: USDC, rail: 'UPI' },                 // paying with the asset on a buy
      { side: 'buy', pay: money(INR, '10'), asset: NATIVE, rail: 'UPI' },                // native is not an anchor asset
      { side: 'buy', pay: money(INR, '10'), asset: fiatAsset('INR'), rail: 'UPI' },      // fiat as target
      { side: 'sell', send: money(INR, '10'), fiat: INR, rail: 'UPI' },                  // sending fiat on a sell
      { side: 'sell', send: money(USDC, '10'), fiat: USDC, rail: 'UPI' },                // receiving the asset
      { side: 'buy', pay: { asset: INR, amount: 10 }, asset: USDC, rail: 'UPI' },        // number amount
      { side: 'buy', pay: money(INR, '10'), asset: USDC, rail: 'UP I' },                 // bad rail
      { side: 'buy', pay: money(INR, '10'), asset: USDC, rail: '' },
    ];
    for (const b of bad) await expect(ns.quotes.compare(b as never)).rejects.toBeInstanceOf(InvalidParameterError);
    expect(calls).toHaveLength(0);
  });
});

describe('quotes.compare — ranking (direction, fees, limits, indicative)', () => {
  const buyA = buyQuote({ id: U(1), anchorId: 'a', receive: usdcLeg('11.1111111'), fee: usdcLeg('0.0000000'), rate: { inrPerUnit: '90', source: 'x' }, rank: 2 });
  // b quotes a BETTER headline rate (91) but takes a 2% fee → NET receive is lower. Fees must count.
  const buyB = buyQuote({ id: U(2), anchorId: 'b', receive: usdcLeg('10.7692306'), fee: usdcLeg('0.2197803'), rate: { inrPerUnit: '91', source: 'x' }, rank: 1 });

  it('BUY: ranks by NET asset received (fees included), not headline rate or the server\'s own rank', async () => {
    const { ns } = mockClient(() => ok([buyB, buyA]));
    const qs = await ns.quotes.compare(buyRequest());
    expect(qs.map((q) => q.anchorId)).toEqual(['a', 'b']);
    expect(qs.map((q) => q.rank)).toEqual([1, 2]);
    expect(qs.every((q) => q.indicative === true)).toBe(true);
  });
  it('SELL: direction flips — more FIAT received wins', async () => {
    const sA = sellQuote({ id: U(1), anchorId: 'a', receive: fiatLeg('900.00') });
    const sB = sellQuote({ id: U(2), anchorId: 'b', receive: fiatLeg('891.80'), fee: usdcLeg('0.2000000'), rate: { inrPerUnit: '91', source: 'x' } });
    const { ns } = mockClient(() => ok([sB, sA]));
    expect((await ns.quotes.compare(sellRequest())).map((q) => q.anchorId)).toEqual(['a', 'b']);
  });
  it('same price: KNOWN limits beat unknown; then lower fee; then server rank — price never loses to limits', () => {
    const base = { ...(buyQuote() as any), expiresAt: new Date(NOW + 1e6), indicative: true as const };
    const mk = (id: string, receive: string, source: 'anchor' | 'unknown', fee = '0.0000000', serverRank = 9) => ({
      ...base, id, receive: { asset: USDC, amount: receive }, fee: { asset: USDC, amount: fee }, limits: { min: null, max: null, source }, serverRank });
    const ranked = rankQuotes([mk('unknownSame', '10', 'unknown'), mk('knownSame', '10', 'anchor'), mk('unknownBetter', '10.1', 'unknown'),
      mk('knownLowFee', '10', 'anchor', '0.1', 5), mk('knownNoFee', '10', 'anchor', '0.0', 6)]);
    expect(ranked.map((q) => q.id)).toEqual(['unknownBetter', 'knownNoFee', 'knownSame', 'knownLowFee', 'unknownSame']);
    expect(ranked[0]!.id).toBe('unknownBetter');            // strictly better price wins even with unknown limits
    expect(ranked.at(-1)!.id).toBe('unknownSame');          // equal price: unknown limits ranks last
    expect(ranked.findIndex((q) => q.id === 'knownNoFee')).toBeLessThan(ranked.findIndex((q) => q.id === 'knownLowFee')); // lower fee first among equals
  });
  it('compares amounts numerically, not lexically ("9" < "10")', () => {
    const base = { ...(buyQuote() as any), expiresAt: new Date(NOW + 1e6), indicative: true as const };
    const mk = (id: string, receive: string) => ({ ...base, id, receive: { asset: USDC, amount: receive }, fee: { asset: USDC, amount: '0' }, limits: { min: null, max: null, source: 'anchor' as const } });
    expect(rankQuotes([mk('nine', '9.5'), mk('ten', '10.25')]).map((q) => q.id)).toEqual(['ten', 'nine']);
  });
  it('requireKnownLimits drops unknown-limit quotes; default keeps them but flagged', async () => {
    const unknown = buyQuote({ id: U(3), anchorId: 'u', limits: { min: null, max: null, source: 'unknown' } });
    const { ns } = mockClient(() => ok([buyA, unknown]));
    const all = await ns.quotes.compare(buyRequest());
    expect(all.find((q) => q.anchorId === 'u')!.limits).toEqual({ min: null, max: null, source: 'unknown' });
    expect((await ns.quotes.compare(buyRequest(), { requireKnownLimits: true })).map((q) => q.anchorId)).toEqual(['a']);
  });
  it('drops quotes that already expired (indicative AND stale), returns [] if all are', async () => {
    const stale = buyQuote({ id: U(4), anchorId: 's', expiresAt: new Date(NOW - 1000).toISOString() });
    const { ns } = mockClient(() => ok([stale, buyA]));
    expect((await ns.quotes.compare(buyRequest())).map((q) => q.anchorId)).toEqual(['a']);
    expect(await mockClient(() => ok([stale])).ns.quotes.compare(buyRequest())).toEqual([]);
  });
  it('returns Money with exact decimal strings and a Date expiry', async () => {
    const [q] = await mockClient(() => ok([buyA])).ns.quotes.compare(buyRequest());
    expect(q!.receive).toEqual({ asset: USDC, amount: '11.1111111' });
    expect(q!.pay).toEqual({ asset: INR, amount: '1000' }); // normalised decimal string
    expect(q!.expiresAt).toBeInstanceOf(Date);
  });
});

describe('quotes.compare — never trust the server blindly', () => {
  const run = (quote: unknown, req = buyRequest()) => mockClient(() => ok([quote])).ns.quotes.compare(req);
  it('binding:true is refused (this SDK only understands indicative quotes)', async () => {
    await expect(run(buyQuote({ binding: true }))).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('a quote for a different ISSUER (same ticker) is refused', async () => {
    await expect(run(buyQuote({ receive: usdcLeg('11.1111111', OTHER_ISSUER), fee: usdcLeg('0.0000000', OTHER_ISSUER) }))).rejects.toThrow(/does not match the request/);
  });
  it('an issued asset without an issuer is refused, never assumed', async () => {
    await expect(run(buyQuote({ receive: { asset: { kind: 'stellar', code: 'USDC' }, amount: '11.1111111' } }))).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('wrong side / wrong pay amount / wrong fiat are refused', async () => {
    await expect(run(buyQuote({ side: 'sell' }))).rejects.toThrow(/does not match/);
    await expect(run(buyQuote({ pay: fiatLeg('999.00') }))).rejects.toThrow(/does not match/);
    await expect(run(buyQuote({ pay: { asset: { kind: 'fiat', code: 'USD' }, amount: '1000.00' } }))).rejects.toThrow(/does not match/);
  });
  it('arithmetic that does not add up is refused (inflated receive, hidden fee, wrong rate)', async () => {
    await expect(run(buyQuote({ receive: usdcLeg('12.0000000') }))).rejects.toThrow(/arithmetic/);                         // more than 1000/90 buys
    await expect(run(buyQuote({ receive: usdcLeg('11.1111111'), fee: usdcLeg('1.0000000') }))).rejects.toThrow(/arithmetic/); // fee not reflected
    await expect(run(buyQuote({ rate: { inrPerUnit: '0', source: 'x' } }))).rejects.toThrow(/arithmetic/);
    await expect(run(sellQuote({ receive: fiatLeg('950.00') }), sellRequest() as never)).rejects.toThrow(/arithmetic/);
  });
  it('schema violations: bad uuid, negative/exponent amounts, junk', async () => {
    for (const q of [buyQuote({ id: 'not-a-uuid' }), buyQuote({ receive: usdcLeg('-1') }), buyQuote({ receive: usdcLeg('1e3') }), buyQuote({ expiresAt: 'tomorrow' }),
      buyQuote({ limits: { min: null, max: null, source: 'x' } }), { ...buyQuote(), pay: undefined }, 'junk', null]) {
      await expect(run(q)).rejects.toBeInstanceOf(InvalidResponseError);
    }
  });
  it('network mismatch on a quote response', async () => {
    await expect(mockClient(() => ok([buyQuote()], 'mainnet')).ns.quotes.compare(buyRequest())).rejects.toBeInstanceOf(NetworkMismatchError);
  });
  it('server errors become typed errors with details intact', async () => {
    const lim = mockClient(() => json(422, { error: { code: 'amount_out_of_limits', message: 'outside', details: [{ anchorId: 'a', limits: { min: '1', max: '2', source: 'anchor' } }] } }));
    const e: any = await lim.ns.quotes.compare(buyRequest()).catch((x) => x);
    expect(e).toBeInstanceOf(AmountOutOfLimitsError);
    expect(e.context.details[0].anchorId).toBe('a');
    await expect(mockClient(() => json(404, { error: { code: 'no_eligible_anchor', message: 'none' } })).ns.quotes.compare(buyRequest())).rejects.toBeInstanceOf(NoEligibleAnchorError);
  });
  it('assertArithmetic tolerates exactly the server\'s flooring (<1 stroop / <1 paisa), no more', () => {
    const mk = (receive: string) => ({ side: 'buy' as const, pay: { asset: INR, amount: '1000.00' }, receive: { asset: USDC, amount: receive }, fee: { asset: USDC, amount: '0' }, rate: { inrPerUnit: '90', source: 'x' } });
    expect(() => assertArithmetic(mk('11.1111111'))).not.toThrow();   // floor of 11.111111111…
    expect(() => assertArithmetic(mk('11.1111110'))).toThrow();       // a full stroop short = hidden fee
    expect(() => assertArithmetic(mk('11.1111112'))).toThrow();       // above the exact value
  });
});

describe('quotes.get', () => {
  it('validates, checks identity and network, and surfaces expiry', async () => {
    const { ns } = mockClient(() => json(200, { network: 'testnet', expired: false, ...buyQuote({ id: '11111111-1111-4111-8111-111111111111' }) }));
    expect((await ns.quotes.get('11111111-1111-4111-8111-111111111111')).expired).toBe(false);
    await expect(ns.quotes.get('../x')).rejects.toBeInstanceOf(InvalidParameterError);
    const other = mockClient(() => json(200, { network: 'testnet', expired: false, ...buyQuote({ id: U(9) }) }));
    await expect(other.ns.quotes.get('11111111-1111-4111-8111-111111111111')).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('is expired when the clock is past expiresAt even if the server says otherwise', async () => {
    const { ns } = mockClient(() => json(200, { network: 'testnet', expired: false, ...buyQuote({ expiresAt: new Date(NOW - 1).toISOString() }) }));
    expect((await ns.quotes.get('11111111-1111-4111-8111-111111111111')).expired).toBe(true);
  });
});

// ─── R6: advisory price-oracle metadata + unavailable anchors ─────────────────────────
describe('quotes — advisory reference/guard (never trusted, never used to rank or price)', () => {
  const REF = { source: 'reflector', role: 'reference_only', referenceNetwork: 'mainnet', anchorNetwork: 'testnet', inrPerUsdc: '92.727511', asOf: '2026-12-11T10:00:00.000Z', ageSeconds: 90 };
  const GUARD = { status: 'warn', mode: 'advisory', blocked: false, deviationBps: 120, depegBps: 4, reasons: ['deviation_warn'] };
  const withMeta = (meta: Record<string, unknown>, o: Record<string, unknown> = {}) => buyQuote({ ...o, rate: { inrPerUnit: '90', source: 'anchor:x', ...meta } });

  it('exposes a validated reference (asOf as a Date) and guard on the quote', async () => {
    const { ns } = mockClient(() => ok([withMeta({ reference: REF, guard: GUARD })]));
    const [q] = await ns.quotes.compare(buyRequest());
    expect(q!.rate.inrPerUnit).toBe('90');                                           // the ANCHOR's rate, untouched by the reference
    expect(q!.rate.reference).toEqual({ ...REF, asOf: new Date('2026-12-11T10:00:00.000Z') });
    expect(q!.rate.guard).toEqual(GUARD);
  });
  it('is absent when the anchor sends none (unchanged shape for existing callers)', async () => {
    const { ns } = mockClient(() => ok([buyQuote()]));
    const [q] = await ns.quotes.compare(buyRequest());
    expect(q!.rate).not.toHaveProperty('reference'); expect(q!.rate).not.toHaveProperty('guard');
  });
  it.each([
    ['reference role', { reference: { ...REF, role: 'executable' } }], ['reference rate format', { reference: { ...REF, inrPerUsdc: '1e9' } }],
    ['reference date', { reference: { ...REF, asOf: 'soon' } }], ['guard status', { guard: { ...GUARD, status: 'great' } }],
    ['guard reasons', { guard: { ...GUARD, reasons: [{ code: 'x' }] } }], ['inconsistent blocked claim', { guard: { ...GUARD, blocked: true } }],
    ['hostile types', { reference: 'DROP TABLE', guard: 42 }],
  ])('drops malformed advisory metadata (%s) but still serves the quote', async (_n, meta) => {
    const { ns } = mockClient(() => ok([withMeta(meta)]));
    const [q] = await ns.quotes.compare(buyRequest());
    expect(q).toBeDefined(); expect(q!.rate.inrPerUnit).toBe('90');
    expect(JSON.stringify(q!.rate)).not.toMatch(/DROP TABLE|executable|great/);
  });
  it('NEVER influences ranking: a glowing reference on the worse quote does not lift it', async () => {
    const a = buyQuote({ id: U(1), anchorId: 'a', receive: usdcLeg('11.1111111'), fee: usdcLeg('0.0000000'), rate: { inrPerUnit: '90', source: 'x' } });
    const b = buyQuote({ id: U(2), anchorId: 'b', receive: usdcLeg('10.0000000'), fee: usdcLeg('0.0000000'), rate: { inrPerUnit: '100', source: 'x', reference: REF, guard: { ...GUARD, status: 'ok', deviationBps: 0 } } });
    const { ns } = mockClient(() => ok([b, a]));
    expect((await ns.quotes.compare(buyRequest())).map((q) => q.anchorId)).toEqual(['a', 'b']);
  });
  it('a quote whose guard says it is BLOCKING new orders is never offered, and is reported as unavailable', async () => {
    const blocked = withMeta({ guard: { status: 'block', mode: 'enforce', blocked: true, deviationBps: 900, depegBps: 1, reasons: [] } }, { id: U(3), anchorId: 'paused', anchorName: 'Paused Anchor' });
    const fine = buyQuote({ id: U(4), anchorId: 'fine' });
    const { ns } = mockClient(() => ok([blocked, fine]));
    const r = await ns.quotes.compareDetailed(buyRequest());
    expect(r.quotes.map((q) => q.anchorId)).toEqual(['fine']);
    expect(r.unavailable).toEqual([{ anchorId: 'paused', anchorName: 'Paused Anchor', reason: 'price_check_pause' }]);
    expect((await ns.quotes.compare(buyRequest())).map((q) => q.anchorId)).toEqual(['fine']);     // compare() keeps its shape
  });
});

describe('quotes.compareDetailed — unavailable anchors are explicit', () => {
  it('relays the aggregator\'s unavailable list', async () => {
    const un = [{ anchorId: 'down', anchorName: 'Down Anchor', reason: 'rate_unavailable' }];
    const { ns } = mockClient(() => json(200, { network: 'testnet', quotes: [buyQuote()], unavailable: un }));
    expect((await ns.quotes.compareDetailed(buyRequest())).unavailable).toEqual(un);
  });
  it('is [] when the server sends none or sends garbage (it never breaks the quotes)', async () => {
    for (const unavailable of [undefined, 'x', [{ anchorId: 'BAD ID', anchorName: 'x', reason: 'rate_unavailable' }], [{ anchorId: 'a', anchorName: 'x', reason: 'because' }]]) {
      const { ns } = mockClient(() => json(200, { network: 'testnet', quotes: [buyQuote()], ...(unavailable === undefined ? {} : { unavailable }) }));
      const r = await ns.quotes.compareDetailed(buyRequest());
      expect(r.unavailable).toEqual([]); expect(r.quotes).toHaveLength(1);
    }
  });
  it('503 rate_unavailable from the aggregator surfaces as a service-unavailable error (no invented quote)', async () => {
    const { ns } = mockClient(() => json(503, { error: { code: 'rate_unavailable', message: 'No eligible anchor could supply a rate right now' } }));
    await expect(ns.quotes.compare(buyRequest())).rejects.toMatchObject({ name: expect.stringMatching(/ServiceUnavailable/) });
  });
});
