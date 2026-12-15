import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No executable price may ever come from a hardcoded constant. These tests drive the real providers with a
// failing network and assert the outcome is an honest error (or a bounded, flagged last-good value), never a number we invented.

const T0 = Date.parse('2026-12-11T10:00:00Z');
const MIN = 60_000;
// vi.resetModules() gives every dynamic import a fresh module graph (and a fresh error class), so identify by name.
const unavailable = { name: 'RateUnavailableError' };

let failing = false;
const okFetch = (body: unknown) => vi.fn(async () => { if (failing) throw new Error('ECONNRESET'); return new Response(JSON.stringify(body), { status: 200 }); });

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0); failing = false; vi.resetModules(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('no hardcoded fallback rate', () => {
  it('the source tree contains no 88.50 / 88.5 constant outside tests', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__tests__' ? [] : walk(`${d}/${e.name}`)) : e.name.endsWith('.ts') ? [`${d}/${e.name}`] : []));
    const hits = walk(root).filter((f) => /\b88\.5\b|\b88\.50\b/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});

describe('CoinMarketCap provider (cmc)', () => {
  const load = async () => { vi.stubEnv('CMC_API_KEY', 'k'); return new (await import('../adapters/rate/cmc.js')).CmcRateProvider(); };
  const body = { data: { 3408: { quote: { INR: { price: 92.9 } } } } };
  it('serves the live value', async () => {
    vi.stubGlobal('fetch', okFetch(body));
    expect(await (await load()).quote()).toMatchObject({ inrPerUsdc: '92.90', source: 'cmc' });
  });
  it('with no key and no cached value it is UNAVAILABLE (it used to invent 88.50)', async () => {
    vi.stubEnv('CMC_API_KEY', '');
    const p = new (await import('../adapters/rate/cmc.js')).CmcRateProvider();
    await expect(p.quote()).rejects.toMatchObject(unavailable);
  });
  it('on refresh failure serves the last REAL value for a bounded grace past its TTL, flagged stale…', async () => {
    const f = okFetch(body); vi.stubGlobal('fetch', f);
    const p = await load(); await p.quote();
    failing = true; vi.setSystemTime(T0 + 60 * MIN + 10 * MIN);          // 1h TTL + 10min: within the 15 min grace
    expect(await p.quote()).toMatchObject({ inrPerUsdc: '92.90', stale: true, source: 'cmc (stale)' });
  });
  it('…and then reports the rate unavailable instead of serving an ancient number', async () => {
    vi.stubGlobal('fetch', okFetch(body));
    const p = await load(); await p.quote();
    failing = true; vi.setSystemTime(T0 + 60 * MIN + 16 * MIN);
    await expect(p.quote()).rejects.toMatchObject(unavailable);
  });
  it('the grace is configurable', async () => {
    vi.stubEnv('RATE_MAX_STALE_MS', String(60 * MIN));
    vi.stubGlobal('fetch', okFetch(body));
    const p = await load(); await p.quote();
    failing = true; vi.setSystemTime(T0 + 60 * MIN + 50 * MIN);
    expect((await p.quote()).stale).toBe(true);
  });
});

describe('live USD→INR provider', () => {
  const load = async () => new (await import('../adapters/rate/live.js')).LiveRateProvider();
  const body = { rates: { INR: 92.84 } };
  it('fresh, then stale within grace, then unavailable', async () => {
    vi.stubGlobal('fetch', okFetch(body));
    const p = await load();
    expect(await p.quote()).toMatchObject({ inrPerUsdc: '92.84', source: 'live' });
    failing = true; vi.setSystemTime(T0 + 61_000 + 10 * MIN);
    expect(await p.quote()).toMatchObject({ inrPerUsdc: '92.84', stale: true });
    vi.setSystemTime(T0 + 61_000 + 16 * MIN);
    await expect(p.quote()).rejects.toMatchObject(unavailable);
  });
  it('never started: unavailable, not a constant', async () => {
    failing = true; vi.stubGlobal('fetch', okFetch(body));
    await expect((await load()).quote()).rejects.toMatchObject(unavailable);
  });
});

describe('CoinGecko provider (default)', () => {
  const body = { stellar: { usd: 0.1, inr: 9.28 }, 'usd-coin': { usd: 1, inr: 92.8 } };
  it('serves stale only within the bounded grace; beyond it the rate is unavailable (it used to serve ANY age)', async () => {
    vi.stubGlobal('fetch', okFetch(body));
    const p = new (await import('../adapters/rate/coingecko.js')).CoinGeckoRateProvider();
    expect((await p.quote()).stale).toBeUndefined();
    failing = true; vi.setSystemTime(T0 + 61_000 + 5 * MIN);
    expect((await p.quote()).stale).toBe(true);
    vi.setSystemTime(T0 + 24 * 60 * MIN);                                // a day later
    await expect(p.quote()).rejects.toMatchObject(unavailable);
  });
});

describe('fixed-price provider (custom tokens / test fixtures)', () => {
  const mk = async () => new (await import('../adapters/rate/mock.js')).MockRateProvider();
  it('serves the DELIBERATELY configured price', async () => {
    vi.stubEnv('RATE_INR_USD', '125.50');
    expect(await (await mk()).quote()).toMatchObject({ inrPerUsdc: '125.50', source: 'mock' });
  });
  it('has NO default: unset, empty or invalid means unavailable', async () => {
    for (const v of ['', 'abc', '0', '-3']) {
      vi.stubEnv('RATE_INR_USD', v);
      await expect((await mk()).quote(), JSON.stringify(v)).rejects.toMatchObject(unavailable);
    }
    vi.unstubAllEnvs(); delete process.env.RATE_INR_USD;
    await expect((await mk()).quote()).rejects.toMatchObject(unavailable);
  });
});
