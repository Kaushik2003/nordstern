import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrKey } from '@stellar/stellar-sdk';

// "My transactions" is scoped to the customer's PROVEN wallets only, including a smart wallet (C...) whose SEP-45 session AP 5.x records as web_auth_account.
const h = vi.hoisted(() => ({ list: vi.fn(), fetchTx: vi.fn(), wallets: vi.fn() }));
vi.mock('../platform.js', () => ({ listTransactions: h.list, fetchTransaction: h.fetchTx, patchTransaction: vi.fn() }));
vi.mock('../adapters/index.js', () => ({ rate: { quote: vi.fn() }, kyc: { getStatus: vi.fn() }, deposit: {}, payout: {} }));
vi.mock('../stellar.js', () => ({ generateMemo: (id: string) => id.slice(0, 8) }));
vi.mock('../customerSession.js', () => ({ requireCustomerSession: (req: any, _r: any, next: any) => { req.customerId = 'cust-1'; next(); }, fetchCustomerWallets: h.wallets }));

const C = StrKey.encodeContract(Buffer.alloc(32, 4)); const OTHER_C = StrKey.encodeContract(Buffer.alloc(32, 8));
let server: http.Server; let base = '';
const tx = (id: string, o: Record<string, unknown>) => ({ id, kind: 'deposit', status: 'completed', started_at: '2026-12-12T00:00:00Z', ...o });
beforeAll(async () => {
  const { customerApiRouter } = await import('../customerApi.js'); const app = express(); app.use(express.json()); app.use('/', customerApiRouter);
  server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });
beforeEach(() => { for (const m of Object.values(h)) m.mockReset(); });

describe('customer transaction scope', () => {
  it('a PROVEN smart wallet sees its own deposits (web_auth_account or sep10_account or destination), and nobody else\'s', async () => {
    h.wallets.mockResolvedValue([C]);
    const all = [tx('a', { web_auth_account: C }), tx('b', { sep10_account: C }), tx('c', { destination_account: C }), tx('x', { web_auth_account: OTHER_C })];
    h.list.mockResolvedValue(all);
    const j = await (await fetch(`${base}/customer/transactions`)).json() as { transactions: { id: string }[] };
    expect(j.transactions.map((t) => t.id).sort()).toEqual(['a', 'b', 'c']);
    h.fetchTx.mockImplementation(async (id: string) => all.find((t) => t.id === id));
    expect((await fetch(`${base}/customer/transactions/a`)).status).toBe(200);
    expect((await fetch(`${base}/customer/transactions/x`)).status).toBe(404);
  });
  it('an UNPROVEN wallet (not in the customer\'s proven list) sees nothing, even for its own address', async () => {
    h.wallets.mockResolvedValue([]); h.list.mockResolvedValue([tx('a', { web_auth_account: C })]); h.fetchTx.mockResolvedValue(tx('a', { web_auth_account: C }));
    expect(((await (await fetch(`${base}/customer/transactions`)).json()) as { transactions: unknown[] }).transactions).toEqual([]);
    expect((await fetch(`${base}/customer/transactions/a`)).status).toBe(404);
  });
});
