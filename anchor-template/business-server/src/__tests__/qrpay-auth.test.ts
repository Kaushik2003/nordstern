import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The REAL app wiring (no mocked session/operator guards): every QR-payment route is closed to anonymous callers, whether or not the capability is enabled.
vi.mock('../adapters/index.js', () => ({ rate: { quote: vi.fn() }, kyc: { getStatus: vi.fn() }, deposit: {}, payout: {} }));
vi.mock('../stellar.js', () => ({ generateMemo: (id: string) => id.slice(0, 8), getTreasuryUsdcBalance: vi.fn(async () => null) }));
vi.mock('../platform.js', () => ({ listTransactions: vi.fn(async () => []), fetchTransaction: vi.fn(), patchTransaction: vi.fn() }));

let server: http.Server; let base = '';
beforeAll(async () => {
  process.env.PLATFORM_JWT_ACCESS_SECRET = 'auth-test-secret-0123456789abcdef0123456789'; process.env.QRPAY_ENABLED = 'true';
  const { createApp } = await import('../app.js'); server = await new Promise<http.Server>((r) => { const s = createApp().listen(0, '127.0.0.1', () => r(s)); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

const ROUTES: [string, string][] = [
  ['GET', '/customer/pay/config'], ['GET', '/customer/pay/profile'], ['POST', '/customer/pay/profile'], ['POST', '/customer/pay/parse'], ['POST', '/customer/pay/payments'], ['GET', '/customer/pay/payments'],
  ['GET', '/customer/pay/payments/x'], ['POST', '/customer/pay/payments/x/submit'], ['POST', '/customer/pay/payments/x/refresh'],
  ['GET', '/admin/qrpay/health'], ['GET', '/admin/qrpay/payments'], ['GET', '/admin/qrpay/payments/x'], ['GET', '/admin/qrpay/reviews'], ['POST', '/admin/qrpay/payments/x/resolve'], ['POST', '/admin/qrpay/reconcile'],
];
describe('anonymous callers', () => {
  it.each(ROUTES)('%s %s is refused with 401', async (method, path) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined }); expect(r.status).toBe(401);
  });
  it('a forged / wrongly-signed customer cookie and an operator-type token are refused', async () => {
    const forged = (await import('node:crypto')).createHmac('sha256', 'not-the-secret').update('a.b').digest('base64url');
    const r1 = await fetch(`${base}/customer/pay/config`, { headers: { cookie: `ns_customer=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4IiwidHlwIjoiY3VzdG9tZXIifQ.${forged}` } }); expect(r1.status).toBe(401);
    const r2 = await fetch(`${base}/admin/qrpay/health`, { headers: { authorization: 'Bearer not.a.token' } }); expect(r2.status).toBe(401);
  });
});
