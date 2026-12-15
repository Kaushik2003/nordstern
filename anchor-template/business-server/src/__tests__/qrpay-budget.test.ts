import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from './_harness.js';

// The provider-call allowance is ONE counter in Postgres: instances (and restarts) that share an API credential and a database share it.
let tdb: TestDb; let pool: Pool; let B: typeof import('../qrpay/budget.js'); let G: typeof import('../qrpay/gaian/client.js'); let P: typeof import('../qrpay/provider.js');
let T = Date.parse('2026-12-12T10:00:30Z');
beforeAll(async () => { tdb = await startTestDb(); pool = tdb.pool; B = await import('../qrpay/budget.js'); G = await import('../qrpay/gaian/client.js'); P = await import('../qrpay/provider.js'); }, 180_000);
afterAll(async () => { await tdb?.stop(); });
beforeEach(async () => { await pool.query('TRUNCATE nordstern.provider_budget'); T = Date.parse('2026-12-12T10:00:30Z'); });
const mk = (scope = 'gaian:abc', l = { readsPerMin: 5, writesPerMin: 3, sharers: 1 }) => new B.PgProviderBudget(scope, l, () => T);

describe('PgProviderBudget', () => {
  it('allows exactly the limit per minute, reports the wait, and resets in the next minute', async () => {
    const b = mk(); const r: number[] = []; for (let i = 0; i < 7; i++) r.push(await b.take('read'));
    expect(r.slice(0, 5)).toEqual([0, 0, 0, 0, 0]); expect(r[5]).toBe(30); expect(r[6]).toBe(30);
    T += 31_000; expect(await b.take('read')).toBe(0);
  });
  it('SEVERAL INSTANCES share one allowance (200 concurrent calls from 4 "instances": exactly the limit succeeds)', async () => {
    const inst = [mk(), mk(), mk(), mk()]; const res = await Promise.all(Array.from({ length: 200 }, (_, i) => inst[i % 4]!.take('read')));
    expect(res.filter((x) => x === 0)).toHaveLength(5); expect((await pool.query(`SELECT n FROM nordstern.provider_budget WHERE class='read'`)).rows[0].n).toBe(5);
  });
  it('reads and writes have separate allowances: exhausting reads never blocks a write', async () => {
    const b = mk(); for (let i = 0; i < 20; i++) await b.take('read'); expect(await b.take('write')).toBe(0); expect(await b.take('write')).toBe(0); expect(await b.take('write')).toBe(0); expect(await b.take('write')).toBeGreaterThan(0);
  });
  it('a different credential (scope) has its own allowance; a restart does not reset it (state is in Postgres)', async () => {
    const a = mk('gaian:aaa'); for (let i = 0; i < 5; i++) await a.take('read'); expect(await a.take('read')).toBeGreaterThan(0);
    expect(await mk('gaian:bbb').take('read')).toBe(0); expect(await mk('gaian:aaa').take('read')).toBeGreaterThan(0);          // "new process", same credential: still exhausted
  });
  it('divides the allowance between databases that share a credential (QRPAY_CREDENTIAL_SHARERS)', async () => {
    const b = mk('gaian:s', { readsPerMin: 50, writesPerMin: 30, sharers: 5 }); const r: number[] = []; for (let i = 0; i < 14; i++) r.push(await b.take('read')); expect(r.filter((x) => x === 0)).toHaveLength(10);   // 50 / 5
  });
  it('the credential tag is a hash, never the credential', () => { const s = B.credentialScope('gaian', 'gaian_SECRETKEY123456'); expect(s).toMatch(/^gaian:[0-9a-f]{16}$/); expect(s).not.toContain('SECRETKEY'); });
  it('the defaults keep one credential under the 5,000 requests/hour production-key budget', () => { const l = B.budgetLimitsFromEnv(); expect((l.readsPerMin + l.writesPerMin) * 60).toBeLessThan(5000); });
});

describe('the Gaian client honours the shared budget', () => {
  const resp = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
  it('a refused call is NOT sent and surfaces as rate-limited (definitively not executed); a write is still allowed while reads are exhausted', async () => {
    const fetchImpl = vi.fn(async () => resp({ data: { userId: 'u', orderId: 'o', status: 1, statusLabel: 's', depositAddress: 'D', memo: 'm', settlementAmount: '1', expiresAt: 'x', encodedTransaction: 'e' } }));
    const budget = mk('gaian:cl', { readsPerMin: 2, writesPerMin: 2, sharers: 1 });
    const p = new G.GaianProvider({ apiKey: 'gaian_K0123456789abcdef', secret: 'S0123456789abcdefghijklmnopqrstuvwxyz', fetchImpl: fetchImpl as unknown as typeof fetch, budget });
    await p.getOrder('a').catch(() => {}); await p.getOrder('b').catch(() => {}); const before = fetchImpl.mock.calls.length;
    const e = await p.getOrder('c').catch((x) => x); expect(e).toBeInstanceOf(P.ProviderRateLimitedError); expect(fetchImpl.mock.calls.length).toBe(before);            // nothing was sent
    await p.ensureUser(); expect(fetchImpl.mock.calls.length).toBe(before + 1);                                                                                         // a write still goes through
    await p.ensureUser(); const w = await p.ensureUser().catch((x) => x); expect(w).toBeInstanceOf(P.ProviderRateLimitedError);                                          // writes have their own cap
  });
});
