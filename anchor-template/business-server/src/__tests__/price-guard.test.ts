import { describe, expect, it } from 'vitest';
import type { RateQuote } from '../adapters/rate/RateProvider.js';
import { DEFAULT_POLICY, type GuardInput, type GuardPolicy, evaluateGuard } from '../reflector/guard.js';
import type { ReferencePrice, ReferenceResult } from '../reflector/reader.js';
import { PriceGuard } from '../reflector/service.js';

const NOW = Date.parse('2026-12-11T10:00:00Z');
const ref = (o: Partial<ReferencePrice> & { ageSec?: number } = {}): ReferenceResult => {
  const { ageSec = 120, ...rest } = o;
  return { ok: true, price: { source: 'reflector', network: 'mainnet', inrPerUsdc: '92.727511', inrUsd: '0.01078776031745', usdcUsd: '1.00032216240192',
    asOf: new Date(NOW - ageSec * 1000).toISOString(), ageSeconds: ageSec, contracts: { fx: 'F', cexdex: 'C' }, ...rest } };
};
const input = (o: Partial<GuardInput> = {}): GuardInput => ({ applicable: true, primary: { inrPerUsdc: '92.73' }, reference: ref(), now: NOW, ...o });
const pol = (o: Partial<GuardPolicy> = {}): GuardPolicy => ({ ...DEFAULT_POLICY, ...o });
const withPrimary = (p: string, mode: GuardPolicy['mode'] = 'enforce', extra: Partial<GuardInput> = {}) => evaluateGuard(input({ primary: { inrPerUsdc: p }, ...extra }), pol({ mode }));

describe('evaluateGuard — deviation', () => {
  it('agreement is ok', () => { expect(withPrimary('92.73')).toMatchObject({ status: 'ok', blocked: false, reasons: [] }); });
  it('warns at 100 bps, blocks (enforce) at 300 bps, measured against the REFERENCE', () => {
    const warn = withPrimary('93.70');              // +1.05%
    expect(warn).toMatchObject({ status: 'warn', blocked: false });
    expect(warn.deviationBps).toBeCloseTo(104.9, 0);
    const block = withPrimary('95.60');             // +3.1%
    expect(block).toMatchObject({ status: 'block', blocked: true });
    expect(block.reasons.map((r) => r.code)).toEqual(['deviation_block']);
  });
  it('is symmetric (a rate too LOW is as suspect as one too high)', () => {
    expect(withPrimary('89.00')).toMatchObject({ status: 'block', blocked: true });
  });
  it('thresholds are inclusive at the boundary', () => {
    const at = (primary: string, reference: string) => evaluateGuard(input({ primary: { inrPerUsdc: primary }, reference: ref({ inrPerUsdc: reference }) }), pol({ mode: 'enforce' }));
    expect(at('101', '100')).toMatchObject({ status: 'warn', deviationBps: 100 });          // exactly 100 bps → warn
    expect(at('100.99', '100').status).toBe('ok');                                          // 99 bps → ok
    expect(at('103', '100')).toMatchObject({ status: 'block', blocked: true, deviationBps: 300 });   // exactly 300 bps → block
    expect(at('102.99', '100')).toMatchObject({ status: 'warn', blocked: false });
  });
  it('the old hardcoded 88.50 fallback would have been caught against today\'s market', () => {
    expect(withPrimary('88.50')).toMatchObject({ status: 'block', blocked: true, deviationBps: expect.any(Number) });
  });
  it('a non-positive or non-numeric primary rate is a block in enforce', () => {
    for (const bad of ['0', '-5', 'abc', '']) expect(withPrimary(bad)).toMatchObject({ status: 'block', blocked: true });
  });
});

describe('evaluateGuard — modes: only enforce can block', () => {
  it('advisory NEVER blocks, however wrong the rate', () => {
    const v = withPrimary('1', 'advisory');
    expect(v).toMatchObject({ status: 'block', blocked: false, mode: 'advisory' });
  });
  it('off does nothing at all', () => {
    expect(withPrimary('1', 'off')).toMatchObject({ status: 'off', blocked: false, reasons: [] });
  });
  it('not_applicable is neutral', () => {
    expect(evaluateGuard(input({ applicable: false, primary: { inrPerUsdc: '1' } }), pol({ mode: 'enforce' }))).toMatchObject({ status: 'not_applicable', blocked: false });
  });
});

describe('evaluateGuard — freshness: a stale or missing reference can NEVER trigger price-based action', () => {
  it('600s old is still used; 601s is not (the 10-minute rule)', () => {
    expect(evaluateGuard(input({ primary: { inrPerUsdc: '1' }, reference: ref({ ageSec: 600 }) }), pol({ mode: 'enforce' }))).toMatchObject({ status: 'block', blocked: true });
    const stale = evaluateGuard(input({ primary: { inrPerUsdc: '1' }, reference: ref({ ageSec: 601 }) }), pol({ mode: 'enforce' }));
    expect(stale).toMatchObject({ status: 'degraded', blocked: false, deviationBps: null, depegBps: null });
    expect(stale.reasons.map((r) => r.code)).toEqual(['reference_stale']);
  });
  it('age comes from the reference\'s own timestamp, not from a value cached when it was fetched', () => {
    const lying = ref({ ageSec: 1_500 });                                 // asOf is 25 min old…
    if (lying.ok) lying.price.ageSeconds = 5;                              // …but a cached field claims 5s
    expect(evaluateGuard(input({ primary: { inrPerUsdc: '1' }, reference: lying }), pol({ mode: 'enforce' }))).toMatchObject({ status: 'degraded', blocked: false });
  });
  it('even a depeg or a jump in a stale reference cannot block', () => {
    const stale = ref({ ageSec: 3_600, usdcUsd: '0.80', previous: { inrUsd: '0.01', usdcUsd: '1.00' } });
    expect(evaluateGuard(input({ reference: stale }), pol({ mode: 'enforce' }))).toMatchObject({ status: 'degraded', blocked: false });
  });
  it.each(['rpc_error', 'timeout', 'breaker_open', 'contract_mismatch', 'no_price', 'bad_data', 'skewed'] as const)('reference unavailable (%s) → degraded, proceeds', (reason) => {
    const v = evaluateGuard(input({ primary: { inrPerUsdc: '1' }, reference: { ok: false, reason } }), pol({ mode: 'enforce' }));
    expect(v).toMatchObject({ status: 'degraded', blocked: false });
    expect(v.reasons[0]!.code).toBe('reference_unavailable');
  });
  it('a reference that was never consulted is degraded, not an error', () => {
    expect(evaluateGuard(input({ reference: null }), pol({ mode: 'enforce' }))).toMatchObject({ status: 'degraded', blocked: false });
  });
  it('a custom staleSec is honoured', () => {
    expect(evaluateGuard(input({ primary: { inrPerUsdc: '1' }, reference: ref({ ageSec: 200 }) }), pol({ mode: 'enforce', staleSec: 120 }))).toMatchObject({ status: 'degraded', blocked: false });
  });
});

describe('evaluateGuard — stablecoin depeg', () => {
  const usdc = (p: string, mode: GuardPolicy['mode'] = 'enforce') => evaluateGuard(input({ reference: ref({ usdcUsd: p }) }), pol({ mode }));
  it('normal wobble is fine (24h range was 0.05%)', () => { expect(usdc('1.0007').status).toBe('ok'); });
  it('warns at 50 bps, blocks at 100 bps, in either direction', () => {
    expect(usdc('0.9945')).toMatchObject({ status: 'warn', blocked: false });
    expect(usdc('0.9895')).toMatchObject({ status: 'block', blocked: true });
    expect(usdc('1.011')).toMatchObject({ status: 'block', blocked: true });
  });
  it('a real depeg (March 2023: ~$0.88) is a block', () => {
    const v = usdc('0.8774'); expect(v.status).toBe('block'); expect(v.reasons.some((r) => r.code === 'depeg_block')).toBe(true);
  });
  it('advisory reports the depeg but never blocks', () => { expect(usdc('0.88', 'advisory')).toMatchObject({ status: 'block', blocked: false }); });
});

describe('evaluateGuard — jump and unverified primary', () => {
  it('a >=100 bps move in one 5-minute tick is a WARNING only', () => {
    const v = evaluateGuard(input({ reference: ref({ previous: { inrUsd: '0.01', usdcUsd: '1.0003' } }) }), pol({ mode: 'enforce' }));   // INR leg moved ~7.9%
    expect(v.status).toBe('warn'); expect(v.blocked).toBe(false);
    expect(v.reasons.map((r) => r.code)).toContain('jump_warn');
  });
  it('a primary served from a stale cache is at least a warning, and is named', () => {
    const v = evaluateGuard(input({ primary: { inrPerUsdc: '92.73', unverified: true } }), pol({ mode: 'enforce' }));
    expect(v.status).toBe('warn'); expect(v.reasons.map((r) => r.code)).toEqual(['primary_unverified']);
  });
  it('an unverified primary with NO usable reference is reported but still never blocks', () => {
    const v = evaluateGuard(input({ primary: { inrPerUsdc: '88.5', unverified: true }, reference: { ok: false, reason: 'rpc_error' } }), pol({ mode: 'enforce' }));
    expect(v).toMatchObject({ status: 'degraded', blocked: false });
    expect(v.reasons.map((r) => r.code).sort()).toEqual(['primary_unverified', 'reference_unavailable']);
  });
});

describe('PriceGuard service — never throws, never calls what it need not', () => {
  const quote = (o: Partial<RateQuote> = {}): RateQuote => ({ inrPerUsdc: '92.73', source: 'cmc', asOf: new Date(NOW).toISOString(), ...o });
  const build = (reader: { inrPerUsdc(): Promise<ReferenceResult> } | null, o: { mode?: GuardPolicy['mode']; applicable?: boolean; net?: 'mainnet' | 'testnet' } = {}) =>
    new PriceGuard({ policy: pol({ mode: o.mode ?? 'enforce' }), reader, applicable: () => o.applicable ?? true, anchorNetwork: o.net ?? 'mainnet', now: () => NOW });
  const counting = (r: ReferenceResult) => { const calls = { n: 0 }; return { calls, reader: { inrPerUsdc: async () => { calls.n++; return r; } } }; };

  it('mode off and not-applicable never consult the oracle', async () => {
    const a = counting(ref()), b = counting(ref());
    expect((await build(a.reader, { mode: 'off' }).assess(quote())).verdict.status).toBe('off');
    expect((await build(b.reader, { applicable: false }).assess(quote())).verdict.status).toBe('not_applicable');
    expect(a.calls.n + b.calls.n).toBe(0);
  });
  it('survives a reader that throws, and a missing reader', async () => {
    const boom = { inrPerUsdc: async () => { throw new Error('kaboom'); } };
    expect((await build(boom).assess(quote({ inrPerUsdc: '1' }))).verdict).toMatchObject({ status: 'degraded', blocked: false });
    expect((await build(null).assess(quote({ inrPerUsdc: '1' }))).verdict).toMatchObject({ status: 'degraded', blocked: false });
  });
  it('a throwing logger callback cannot affect the verdict', async () => {
    const g = new PriceGuard({ policy: pol(), reader: counting(ref()).reader, applicable: () => true, anchorNetwork: 'mainnet', now: () => NOW, onVerdict: () => { throw new Error('log failed'); } });
    expect((await g.assess(quote())).verdict.status).toBe('ok');
  });
  it('labels the reference as read-only data and says when it crosses networks (testnet anchor)', async () => {
    const same = (await build(counting(ref()).reader).assess(quote())).reference!;
    expect(same).toMatchObject({ source: 'reflector', role: 'reference_only', referenceNetwork: 'mainnet', anchorNetwork: 'mainnet', ageSeconds: 120 });
    const cross = (await build(counting(ref()).reader, { net: 'testnet' }).assess(quote())).reference!;
    expect(cross).toMatchObject({ referenceNetwork: 'mainnet', anchorNetwork: 'testnet' });
    expect(cross.note).toMatch(/mainnet reference data \(this anchor runs on testnet\)\. Not an executable price/);
  });
  it('passes the primary\'s stale flag through as "unverified"', async () => {
    const v = (await build(counting(ref()).reader).assess(quote({ stale: true }))).verdict;
    expect(v.reasons.map((r) => r.code)).toContain('primary_unverified');
  });
  it('exposes the reference only when it is usable data (none on failure)', async () => {
    expect((await build(counting({ ok: false, reason: 'rpc_error' }).reader).assess(quote())).reference).toBeNull();
  });
});
