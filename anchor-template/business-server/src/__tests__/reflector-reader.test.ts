import { describe, expect, it, vi } from 'vitest';
import type { xdr } from '@stellar/stellar-sdk';
import { ReflectorReader, REFLECTOR_MAINNET, type Simulate } from '../reflector/reader.js';

// Fixture = values recorded from the REAL mainnet oracles on 2026-12-11 (see docs): INR/USD, USDC/USD, 14 decimals, 300s ticks.
const NOW = 1_796_981_100_000 + 140_000;                       // ms: 140s after the latest tick
const TICK = 1_796_981_100;
const INR = [{ price: 1078776031745n, timestamp: BigInt(TICK) }, { price: 1078048166342n, timestamp: BigInt(TICK - 300) }];
const USDC = [{ price: 100032216240192n, timestamp: BigInt(TICK) }, { price: 100030427991265n, timestamp: BigInt(TICK - 300) }];
const META = { decimals: 14, base: ['Other', 'USD'], resolution: 300 };

type Overrides = Partial<{ inr: unknown; usdc: unknown; meta: Partial<typeof META>; throws: Error }>;
function oracle(o: Overrides = {}) {
  const calls: string[] = [];
  const simulate: Simulate = async (contract: string, method: string, args: xdr.ScVal[] = []) => {
    void args;
    calls.push(`${contract === REFLECTOR_MAINNET.fx ? 'fx' : 'cexdex'}.${method}`);
    if (o.throws) throw o.throws;
    if (method === 'prices') return contract === REFLECTOR_MAINNET.fx ? ('inr' in o ? o.inr : INR) : ('usdc' in o ? o.usdc : USDC);   // `in`, not `??`: null is a legitimate answer
    if (method in META) return { ...META, ...o.meta }[method as keyof typeof META];
    throw new Error(`unexpected ${method}`);
  };
  return { simulate, calls, prices: () => calls.filter((c) => c.endsWith('.prices')).length };
}
const reader = (o: Overrides = {}, extra: Partial<ConstructorParameters<typeof ReflectorReader>[0]> = {}, clock = { t: NOW }) => {
  const orc = oracle(o);
  return { r: new ReflectorReader({ simulate: orc.simulate, now: () => clock.t, ...extra }), orc, clock };
};

describe('ReflectorReader — decoding and the cross-rate', () => {
  it('derives INR per USDC from the two legs with exact decimal maths', async () => {
    const res = await reader().r.inrPerUsdc();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.price).toMatchObject({
      source: 'reflector', network: 'mainnet', inrPerUsdc: '92.727511', inrUsd: '0.01078776031745', usdcUsd: '1.00032216240192',
      previous: { inrUsd: '0.01078048166342', usdcUsd: '1.00030427991265' }, ageSeconds: 140,
      contracts: { fx: REFLECTOR_MAINNET.fx, cexdex: REFLECTOR_MAINNET.cexdex },
    });
    expect(res.price.asOf).toBe(new Date(TICK * 1000).toISOString());
  });
  it('reports the age of the OLDER leg', async () => {
    const res = await reader({ inr: [{ price: 1078776031745n, timestamp: BigInt(TICK - 300) }] }).r.inrPerUsdc();
    expect(res.ok && res.price.ageSeconds).toBe(440);
  });
  it('works without a previous tick', async () => {
    const res = await reader({ inr: [INR[0]], usdc: [USDC[0]] }).r.inrPerUsdc();
    expect(res.ok && res.price.previous).toBeUndefined();
  });
});

describe('ReflectorReader — refuses data it cannot trust (as a value, never a throw)', () => {
  it.each([
    ['no price for the asset (null)', { inr: null }, 'no_price'],
    ['empty history', { usdc: [] }, 'no_price'],
    ['a zero price', { inr: [{ price: 0n, timestamp: BigInt(TICK) }] }, 'bad_data'],
    ['a negative price', { usdc: [{ price: -5n, timestamp: BigInt(TICK) }] }, 'bad_data'],
    ['a timestamp from the future', { inr: [{ price: 1078776031745n, timestamp: BigInt(TICK + 3600) }] }, 'bad_data'],
    ['a mis-scaled price (1000x: wrong decimals)', { inr: [{ price: 1078776031745000n, timestamp: BigInt(TICK) }] }, 'bad_data'],
    ['USDC far from $1 (decode error, not a market move)', { usdc: [{ price: 1000000000000000n, timestamp: BigInt(TICK) }] }, 'bad_data'],
    ['legs from different moments (>2 ticks apart)', { usdc: [{ price: 100032216240192n, timestamp: BigInt(TICK - 1200) }] }, 'skewed'],
    ['garbage instead of ticks', { inr: [{ nope: 1 }] }, 'no_price'],
    ['a different number of decimals', { meta: { decimals: 7 } }, 'contract_mismatch'],
    ['a base other than USD', { meta: { base: ['Other', 'EUR'] } }, 'contract_mismatch'],
    ['a stellar-asset base', { meta: { base: ['Stellar', 'CABC'] } }, 'contract_mismatch'],
    ['a much slower tick than validated', { meta: { resolution: 3600 } }, 'contract_mismatch'],
  ] as const)('%s → %s', async (_n, o, reason) => {
    const res = await reader(o as Overrides).r.inrPerUsdc();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe(reason);
  });
  it('classifies RPC failures and timeouts, and NEVER throws, even if simulate throws synchronously', async () => {
    const down = await reader({ throws: new Error('connect ECONNREFUSED') }).r.inrPerUsdc();
    expect(down).toMatchObject({ ok: false, reason: 'rpc_error' });
    const slow = await reader({ throws: new Error('timeout') }).r.inrPerUsdc();
    expect(slow).toMatchObject({ ok: false, reason: 'timeout' });
    const sync = new ReflectorReader({ simulate: (() => { throw new TypeError('boom'); }) as unknown as Simulate, now: () => NOW });
    await expect(sync.inrPerUsdc()).resolves.toMatchObject({ ok: false });
  });
});

describe('ReflectorReader — protects the callers and the RPC', () => {
  it('caches for cacheMs, then refetches; checks contract metadata only once per hour', async () => {
    const { r, orc, clock } = reader();
    await r.inrPerUsdc(); await r.inrPerUsdc();
    expect(orc.prices()).toBe(2);                                // 2 legs, ONE fetch
    clock.t += 31_000; await r.inrPerUsdc();
    expect(orc.prices()).toBe(4);
    expect(orc.calls.filter((c) => c.endsWith('.decimals'))).toHaveLength(2);   // metadata not re-read
    clock.t += 3_700_000; await r.inrPerUsdc();
    expect(orc.calls.filter((c) => c.endsWith('.decimals'))).toHaveLength(4);   // …but re-validated after an hour
  });
  it('coalesces concurrent callers into one fetch', async () => {
    const { r, orc } = reader();
    await Promise.all([r.inrPerUsdc(), r.inrPerUsdc(), r.inrPerUsdc()]);
    expect(orc.prices()).toBe(2);
  });
  it('circuit breaker: after repeated RPC failures it stops calling, then recovers', async () => {
    const clock = { t: NOW };
    let healthy = false;
    const simulate = vi.fn(async (c: string, m: string) => {
      if (!healthy) throw new Error('ECONNREFUSED');
      if (m === 'prices') return c === REFLECTOR_MAINNET.fx ? INR : USDC;
      return META[m as keyof typeof META];
    });
    const r = new ReflectorReader({ simulate: simulate as unknown as Simulate, now: () => clock.t, breakerThreshold: 3, breakerOpenMs: 60_000, cacheMs: 0 });
    for (let i = 0; i < 3; i++) { clock.t += 1; await r.inrPerUsdc(); }
    const before = simulate.mock.calls.length;
    const open = await r.inrPerUsdc();
    expect(open).toMatchObject({ ok: false, reason: 'breaker_open' });
    expect(simulate.mock.calls.length).toBe(before);             // no RPC while open
    healthy = true; clock.t += 61_000;
    await expect(r.inrPerUsdc()).resolves.toMatchObject({ ok: true });
  });
  it('a non-failure (e.g. no_price) does not trip the breaker', async () => {
    const { r } = reader({ inr: null }, { cacheMs: 0, breakerThreshold: 2 });
    for (let i = 0; i < 5; i++) expect(await r.inrPerUsdc()).toMatchObject({ reason: 'no_price' });
  });
  it('labels the network it read from', async () => {
    const res = await reader({}, { network: 'testnet' }).r.inrPerUsdc();
    expect(res.ok && res.price.network).toBe('testnet');
  });
});

describe('ReflectorReader — a slow oracle must never slow a caller down', () => {
  it('returns `timeout` after deadlineMs while the fetch CONTINUES and warms the cache for the next caller', async () => {
    const orc = oracle();
    let slow = true;
    const simulate: Simulate = async (c, m, a) => { if (slow) await new Promise((r) => setTimeout(r, 120)); return orc.simulate(c, m, a); };
    const r = new ReflectorReader({ simulate, now: () => NOW, deadlineMs: 20 });
    const t0 = Date.now();
    expect(await r.inrPerUsdc()).toMatchObject({ ok: false, reason: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(100);                       // the caller was released at the deadline…
    slow = false;
    await new Promise((res) => setTimeout(res, 500));                // …the background fetch finished
    const t1 = Date.now();
    expect(await r.inrPerUsdc()).toMatchObject({ ok: true });         // …and the next caller gets the cached value instantly
    expect(Date.now() - t1).toBeLessThan(50);
  });
  it('a deadline miss is not an RPC failure: it does not trip the breaker', async () => {
    const simulate: Simulate = (c, m) => new Promise((resolve) => setTimeout(() => resolve(m === 'prices' ? (c === REFLECTOR_MAINNET.fx ? INR : USDC) : META[m as keyof typeof META]), 60));
    const r = new ReflectorReader({ simulate, now: () => NOW, deadlineMs: 5, cacheMs: 0, breakerThreshold: 1 });
    for (let i = 0; i < 3; i++) expect(await r.inrPerUsdc()).toMatchObject({ reason: 'timeout' });
    await new Promise((res) => setTimeout(res, 400));
    expect((await r.inrPerUsdc())).not.toMatchObject({ reason: 'breaker_open' });
  });
});
