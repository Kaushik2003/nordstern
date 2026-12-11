import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Cashfree adapter against a fake HTTP layer: every ambiguous outcome must be reported as UNKNOWN, never as a
// failure the poller would retry, and the transfer_id must be the idempotency key.
const args = { transactionId: 'tx-123456789012', idempotencyKey: 'tx-123456789012', inrAmount: '927.20', usdcAmount: '10', destination: 'a@upi' };
let calls: Array<{ url: string; method: string; body?: any }>;
const res = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const route = (handler: (url: string, init: RequestInit) => Response | Promise<Response>) => vi.stubGlobal('fetch', vi.fn(async (u: string, init: RequestInit = {}) => {
  calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined });
  return handler(u, init);
}));
const load = async (env: Record<string, string> = { CASHFREE_APP_ID: 'id', CASHFREE_SECRET: 'sec' }) => {
  vi.resetModules(); for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const m = await import('../adapters/payout/cashfree.js'); return new m.CashfreePayoutProvider();
};
const isTransferPost = (u: string, i: RequestInit) => u.endsWith('/transfers') && i.method === 'POST';
beforeEach(() => { calls = []; });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('Cashfree payouts — outcome classification', () => {
  it('uses the idempotency key as transfer_id', async () => {
    route((u, i) => (isTransferPost(u, i) ? res(200, { data: { status: 'RECEIVED', cf_transfer_id: 'cf1' } }) : res(200)));
    expect(await (await load()).disburse(args)).toEqual({ status: 'pending', reference: 'cf1' });
    expect(calls.find((c) => c.url.endsWith('/transfers'))!.body.transfer_id).toBe('tx-123456789012');
  });
  it('SUCCESS → completed; FAILED/REJECTED/REVERSED → failed (definitive)', async () => {
    route((u, i) => (isTransferPost(u, i) ? res(200, { data: { status: 'SUCCESS', cf_transfer_id: 'cf2' } }) : res(200)));
    expect(await (await load()).disburse(args)).toEqual({ status: 'completed', reference: 'cf2' });
    route((u, i) => (isTransferPost(u, i) ? res(200, { data: { status: 'REJECTED' } }) : res(200)));
    expect((await (await load()).disburse(args)).status).toBe('failed');
  });
  it('a TIMEOUT / dropped connection is UNKNOWN (the PSP may have executed it)', async () => {
    route((u, i) => { if (isTransferPost(u, i)) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); return res(200); });
    await expect((await load()).disburse(args)).rejects.toMatchObject({ name: 'PayoutOutcomeUnknownError' });
    route((u, i) => { if (isTransferPost(u, i)) throw new TypeError('fetch failed'); return res(200); });
    await expect((await load()).disburse(args)).rejects.toMatchObject({ name: 'PayoutOutcomeUnknownError' });
  });
  it.each([500, 502, 503, 504])('HTTP %s is UNKNOWN, not a failure', async (code) => {
    route((u, i) => (isTransferPost(u, i) ? res(code, { message: 'upstream' }) : res(200)));
    await expect((await load()).disburse(args)).rejects.toMatchObject({ name: 'PayoutOutcomeUnknownError' });
  });
  it('a retry that hits "already exists" (409) reports what Cashfree HOLDS — here: it was paid', async () => {
    route((u, i) => {
      if (isTransferPost(u, i)) return res(409, { code: 'transfer_id_already_exists' });
      if (u.includes('/transfers?transfer_id=')) return res(200, { data: { status: 'SUCCESS', cf_transfer_id: 'cf3' } });
      return res(200);
    });
    expect(await (await load()).disburse(args)).toEqual({ status: 'completed', reference: 'cf3' });
  });
  it('"already exists" but the lookup fails → UNKNOWN (never a failure)', async () => {
    route((u, i) => (isTransferPost(u, i) ? res(409, { code: 'transfer_id_already_exists' }) : u.includes('?transfer_id=') ? res(503) : res(200)));
    await expect((await load()).disburse(args)).rejects.toMatchObject({ name: 'PayoutOutcomeUnknownError' });
  });
  it('a plain 4xx validation/auth refusal is a definitive failure (nothing was sent)', async () => {
    route((u, i) => (isTransferPost(u, i) ? res(422, { message: 'invalid beneficiary' }) : res(200)));
    expect(await (await load()).disburse(args)).toEqual({ status: 'failed', message: 'invalid beneficiary' });
  });
  it('missing credentials: provably not sent', async () => {
    route(() => res(200));
    await expect((await load({ CASHFREE_APP_ID: '', CASHFREE_SECRET: '' })).disburse(args)).rejects.toMatchObject({ name: 'PayoutNotSentError' });
    expect(calls).toHaveLength(0);
  });
});

describe('Cashfree payouts — status()', () => {
  it('maps SUCCESS / FAILED / in-flight', async () => {
    const st = async (body: unknown) => { route(() => res(200, body)); return (await load()).status('k'); };
    expect(await st({ data: { status: 'SUCCESS', cf_transfer_id: 'c' } })).toEqual({ status: 'completed', reference: 'c' });
    expect(await st({ data: { status: 'FAILED' } })).toMatchObject({ status: 'failed' });
    expect(await st({ data: { status: 'PENDING' } })).toMatchObject({ status: 'pending' });
  });
  it('404 / not-found code → not_found (the PSP never saw it); any other error throws (cannot tell)', async () => {
    route(() => res(404, { code: 'transfer_id_not_found' }));
    expect(await (await load()).status('k')).toEqual({ status: 'not_found' });
    route(() => res(503));
    await expect((await load()).status('k')).rejects.toThrow(/503/);
  });
});
