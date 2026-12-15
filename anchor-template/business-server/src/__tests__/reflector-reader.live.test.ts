import { describe, expect, it } from 'vitest';
import { ReflectorReader, sorobanSimulate } from '../reflector/reader.js';

// LIVE, read-only: queries Reflector's real MAINNET oracles over a public Soroban RPC (free, no key, nothing submitted).
// Network-dependent, so it is skipped unless you opt in:   REFLECTOR_LIVE=1 npm test -- reflector-reader.live
//   REFLECTOR_RPC_URL=<your endpoint> to use a different RPC.
describe.skipIf(process.env.REFLECTOR_LIVE !== '1')('ReflectorReader against the REAL mainnet oracles', () => {
  const rpc = process.env.REFLECTOR_RPC_URL ?? 'https://soroban-rpc.mainnet.stellar.gateway.fm';
  const reader = new ReflectorReader({ simulate: sorobanSimulate(rpc, 15_000), deadlineMs: 30_000 })   // correctness test, not a latency test;

  it('reads fresh INR/USD and USDC/USD, validates the contracts, and produces a sane INR/USDC cross-rate', async () => {
    const res = await reader.inrPerUsdc();
    expect(res, JSON.stringify(res)).toMatchObject({ ok: true });
    if (!res.ok) return;
    const p = res.price;
    console.log('[live] reflector', { inrPerUsdc: p.inrPerUsdc, inrUsd: p.inrUsd, usdcUsd: p.usdcUsd, ageSeconds: p.ageSeconds, asOf: p.asOf });
    expect(p.ageSeconds).toBeLessThan(900);                              // ticks every 5 minutes
    expect(Math.abs(Number(p.usdcUsd) - 1)).toBeLessThan(0.02);          // USDC is a stablecoin
    expect(Number(p.inrPerUsdc)).toBeGreaterThan(50); expect(Number(p.inrPerUsdc)).toBeLessThan(150);
    expect(p.previous).toBeDefined();
  });

  it('agrees with an independent public FX source within a few percent', async () => {
    const res = await reader.inrPerUsdc();
    if (!res.ok) throw new Error(`reflector unavailable: ${res.reason}`);
    const fx = (await (await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(10_000) })).json()) as { rates: { INR: number } };
    const deviationBps = (Math.abs(Number(res.price.inrPerUsdc) - fx.rates.INR * Number(res.price.usdcUsd)) / Number(res.price.inrPerUsdc)) * 10_000;
    console.log('[live] vs er-api', { reflector: res.price.inrPerUsdc, erApiUsdInr: fx.rates.INR, deviationBps: deviationBps.toFixed(1) });
    expect(deviationBps).toBeLessThan(300);                              // the default block threshold
  });
});
