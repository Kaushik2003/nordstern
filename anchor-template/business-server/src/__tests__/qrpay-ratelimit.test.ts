import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SlidingWindow, limitsFromEnv, makeRateLimits } from '../qrpay/rateLimit.js';

// Provider-facing rate limits: a customer (or a script behind a stolen session) must not be able to burn the tenant's provider budget.
const h = vi.hoisted(() => ({ who: { id: 'cust-1' } }));
vi.mock('../adapters/index.js', () => ({ rate: { quote: vi.fn() }, kyc: { getStatus: vi.fn() }, deposit: {}, payout: {} }));
vi.mock('../stellar.js', () => ({ generateMemo: (id: string) => id.slice(0, 8) }));
vi.mock('../platform.js', () => ({ listTransactions: vi.fn(async () => []), fetchTransaction: vi.fn(), patchTransaction: vi.fn() }));
vi.mock('../customerSession.js', () => ({ requireCustomerSession: (req: any, _r: any, next: any) => { req.customerId = h.who.id; next(); }, fetchCustomerWallets: vi.fn(async () => []) }));

describe('SlidingWindow', () => {
  it('allows `limit` hits per window per key, reports the wait, and forgets old hits', () => {
    let t = 0; const w = new SlidingWindow(3, 60_000, () => t);
    expect([w.take('a'), w.take('a'), w.take('a')]).toEqual([0, 0, 0]); expect(w.take('a')).toBe(60); t = 30_000; expect(w.take('a')).toBe(30); expect(w.take('b')).toBe(0);
    t = 60_001; expect(w.take('a')).toBe(0);
  });
  it('defaults keep the global provider budget under the production key budget (5,000/hour)', () => { expect(limitsFromEnv().globalProviderPerMin * 60).toBeLessThan(5000); });
});

describe('the HTTP surface', () => {
  let server: http.Server; let base = ''; let parseCalls = 0; let T = 0; let mod: typeof import('../qrpay/routes.js');
  beforeAll(async () => {
    process.env.QRPAY_ENABLED = 'true'; const S = await import('../qrpay/service.js'); const { MockQrPayProvider } = await import('../qrpay/mock.js');
    const p = new MockQrPayProvider(); const orig = p.parseQr.bind(p); p.parseQr = async (...a) => { parseCalls++; return orig(...a); }; S.configureQrPay({ provider: p, horizon: {} as never, now: () => T });
    mod = await import('../qrpay/routes.js'); const { customerApiRouter } = await import('../customerApi.js');
    const app = express(); app.use(express.json()); app.use('/', customerApiRouter); server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });
  beforeEach(() => { parseCalls = 0; T = 1_000_000; mod.rl.limit = makeRateLimits({ parsePerMin: 3, createPerMin: 2, refreshPerMin: 4, submitPerMin: 2, readPerMin: 5, customerProviderPerMin: 6, globalProviderPerMin: 8 }, () => T); h.who.id = 'cust-1'; });
  const parse = (who = 'cust-1') => { h.who.id = who; return fetch(`${base}/customer/pay/parse`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ qr: '00020101021238600010A0000007270130000697040701', country: 'VN' }) }); };

  it('a customer is cut off after the per-route limit: 429 with Retry-After, and the provider is NOT called for refused requests', async () => {
    for (let i = 0; i < 3; i++) expect((await parse()).status).toBe(200); expect(parseCalls).toBe(3);
    const r = await parse(); expect(r.status).toBe(429); expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0); expect((await r.json()).code).toBe('rate_limited'); expect(parseCalls).toBe(3);
    T += 61_000; expect((await parse()).status).toBe(200);
  });
  it('one customer cannot exhaust another customer\'s allowance', async () => {
    for (let i = 0; i < 4; i++) await parse('noisy'); expect((await parse('noisy')).status).toBe(429); expect((await parse('quiet')).status).toBe(200);
  });
  it('the global provider budget protects the tenant: many customers together cannot exceed it', async () => {
    const codes: number[] = []; for (let i = 0; i < 12; i++) codes.push((await parse(`c${i}`)).status); expect(codes.filter((c) => c === 200)).toHaveLength(8); expect(codes.filter((c) => c === 429).length).toBe(4); expect(parseCalls).toBe(8);
  });
  it('cheap reads have their own, higher limit and never touch the provider budget', async () => {
    h.who.id = 'cust-1'; const s = []; for (let i = 0; i < 7; i++) s.push((await fetch(`${base}/customer/pay/config`)).status); expect(s.filter((x) => x === 200).length).toBe(7);
  });
});
