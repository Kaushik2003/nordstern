import { describe, expect, it, vi } from 'vitest';

// pricing.ts imports the real adapter factory (which demands KYC credentials); like the other money-flow tests, stub it.
vi.mock('../adapters/index.js', () => ({ rate: { quote: vi.fn() } }));
import { RateUnavailableError, type RateQuote } from '../adapters/rate/RateProvider.js';
import { DEFAULT_POLICY, type GuardPolicy } from '../reflector/guard.js';
import type { ReferenceResult } from '../reflector/reader.js';
import { PriceGuard } from '../reflector/service.js';
import { createPricing, inrFor } from '../pricing.js';

const NOW = Date.parse('2026-12-11T10:00:00Z');
const REF: ReferenceResult = { ok: true, price: { source: 'reflector', network: 'mainnet', inrPerUsdc: '92.727511', inrUsd: '0.01078776031745', usdcUsd: '1.00032216240192',
  asOf: new Date(NOW - 120_000).toISOString(), ageSeconds: 120, contracts: { fx: 'F', cexdex: 'C' } } };
const quote = (p: string, o: Partial<RateQuote> = {}): RateQuote => ({ inrPerUsdc: p, source: 'cmc', asOf: new Date(NOW).toISOString(), ...o });
function build(o: { rate: () => Promise<RateQuote>; ref?: ReferenceResult | (() => Promise<ReferenceResult>); mode?: GuardPolicy['mode'] }) {
  const reader = { inrPerUsdc: vi.fn(async () => (typeof o.ref === 'function' ? o.ref() : (o.ref ?? REF))) };
  const rate = { quote: vi.fn(o.rate) };
  const guard = new PriceGuard({ policy: { ...DEFAULT_POLICY, mode: o.mode ?? 'enforce' }, reader, applicable: () => true, anchorNetwork: 'mainnet', now: () => NOW });
  return { pricing: createPricing({ rate, guard }), reader, rate };
}

describe('inrFor — fixed-precision money', () => {
  it('is exact where binary floats are not', () => {
    expect(inrFor('1.005', '1')).toBe('1.01');                  // Number(1.005).toFixed(2) === "1.00"
    expect(inrFor('0.1', '3')).toBe('0.30');
    expect(inrFor('10.5', '92.72')).toBe('973.56');
    expect(inrFor('1.15', '100')).toBe('115.00');
    expect(inrFor('0.07', '92.73')).toBe('6.49');               // 6.4911 → paise
    expect(inrFor('123456789.12', '92.727511')).toBe('11447840771.15');   // large, no precision loss
  });
  it('rounds half-up to paise', () => {
    expect(inrFor('0.005', '1')).toBe('0.01'); expect(inrFor('0.0049', '1')).toBe('0.00');
  });
  it('accepts plain decimals only: no exponent, hex, Infinity or absurd magnitude', () => {
    for (const bad of ['1e3', '1E3', '0x10', 'Infinity', '1e400', '+5', ' 5', '5 ', '1,000', '1_000', '1234567890123456']) {
      expect(inrFor(bad, '90'), `amount ${bad}`).toBeNull();
      expect(inrFor('10', bad), `rate ${bad}`).toBeNull();
    }
    expect(inrFor('999999999999999', '1')).toBe('999999999999999.00');
  });
  it('refuses nonsense rather than producing a number', () => {
    for (const [a, r] of [['abc', '90'], ['10', 'abc'], ['-1', '90'], ['10', '0'], ['10', '-5'], ['', '90'], ['10', '']] as const) expect(inrFor(a, r), `${a} × ${r}`).toBeNull();
  });
});

describe('priceNewOrder — the guard only ever gates the CREATION of an order', () => {
  it('agreeing rates: priced from the ANCHOR\'s own rate (never the reference)', async () => {
    const { pricing } = build({ rate: async () => quote('92.73') });
    const r = await pricing.priceNewOrder('10');
    expect(r).toMatchObject({ kind: 'ok', inrAmount: '927.30', inrPerUsdc: '92.73', rateSource: 'cmc' });
  });
  it('the reference NEVER determines the price, even when the anchor\'s own rate is "wrong"', async () => {
    const { pricing } = build({ rate: async () => quote('95.00'), mode: 'advisory' });     // 2.4% off: warn, advisory
    const r = await pricing.priceNewOrder('10');
    expect(r).toMatchObject({ kind: 'ok', inrPerUsdc: '95.00', inrAmount: '950.00' });    // 92.727511 appears nowhere in the price
    if (r.kind === 'ok') expect(r.assessment.verdict.status).toBe('warn');
  });
  it('enforce + a fresh, deviating reference → blocked (nothing is priced for the caller)', async () => {
    const { pricing } = build({ rate: async () => quote('88.50') });
    const r = await pricing.priceNewOrder('10');
    expect(r.kind).toBe('blocked');
    if (r.kind === 'blocked') expect(r.assessment.verdict.reasons.map((x) => x.code)).toContain('deviation_block');
  });
  it('advisory never blocks', async () => {
    expect((await build({ rate: async () => quote('88.50'), mode: 'advisory' }).pricing.priceNewOrder('10')).kind).toBe('ok');
  });
  it.each([
    ['the oracle is down', { ok: false, reason: 'rpc_error' } as ReferenceResult],
    ['the oracle returns no price', { ok: false, reason: 'no_price' } as ReferenceResult],
    ['the oracle data is stale (11 min)', { ok: true, price: { ...(REF as { ok: true; price: typeof REF extends { ok: true; price: infer P } ? P : never }).price, asOf: new Date(NOW - 660_000).toISOString() } } as ReferenceResult],
  ])('enforce + %s → the order is priced and proceeds, even at a wildly different rate', async (_n, ref) => {
    expect((await build({ rate: async () => quote('50'), ref }).pricing.priceNewOrder('10')).kind).toBe('ok');
  });
  it('a reader that THROWS cannot break pricing', async () => {
    const r = await build({ rate: async () => quote('92.73'), ref: async () => { throw new Error('rpc exploded'); } }).pricing.priceNewOrder('10');
    expect(r.kind).toBe('ok');
  });
  it('the anchor\'s own feed being down is "unavailable" (no constant is substituted), and the oracle is not even consulted', async () => {
    const { pricing, reader } = build({ rate: async () => { throw new RateUnavailableError('feed down'); } });
    expect(await pricing.priceNewOrder('10')).toMatchObject({ kind: 'unavailable' });
    expect(reader.inrPerUsdc).not.toHaveBeenCalled();
  });
  it('a stale-cache primary is flagged, and enforce can still block it against a fresh reference', async () => {
    const { pricing } = build({ rate: async () => quote('88.50', { stale: true, source: 'cmc (stale)' }) });
    expect((await pricing.priceNewOrder('10')).kind).toBe('blocked');
  });
  it('unexpected provider errors are not swallowed as "unavailable"', async () => {
    await expect(build({ rate: async () => { throw new TypeError('bug'); } }).pricing.priceNewOrder('10')).rejects.toBeInstanceOf(TypeError);
  });
  it('invalid amounts are rejected before any oracle call', async () => {
    const { pricing, reader } = build({ rate: async () => quote('92.73') });
    expect(await pricing.priceNewOrder('abc')).toMatchObject({ kind: 'unavailable' });
    expect(reader.inrPerUsdc).not.toHaveBeenCalled();
  });
});

describe('quoteWithAssessment (indicative /api/quote): annotates, never blocks the response', () => {
  it('returns the anchor\'s quote untouched plus a labelled reference', async () => {
    const { pricing } = build({ rate: async () => quote('92.73') });
    const { quote: q, assessment } = await pricing.quoteWithAssessment();
    expect(q.inrPerUsdc).toBe('92.73');
    expect(assessment.reference).toMatchObject({ role: 'reference_only', source: 'reflector' });
  });
  it('even a "block" verdict is just metadata here: the quote is still returned', async () => {
    const { quote: q, assessment } = await build({ rate: async () => quote('50') }).pricing.quoteWithAssessment();
    expect(q.inrPerUsdc).toBe('50'); expect(assessment.verdict.blocked).toBe(true);
  });
});
