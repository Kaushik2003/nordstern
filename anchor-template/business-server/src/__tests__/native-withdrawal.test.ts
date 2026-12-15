import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTestDb, type TestDb } from './_harness.js';

// The native app flow: opening/reading NEVER locks a rate or reveals where to send; only the explicit confirm does.
const h = vi.hoisted(() => ({ fetchTx: vi.fn(), patch: vi.fn(), kyc: vi.fn(), rate: vi.fn(), reference: vi.fn(), wallets: vi.fn() }));
vi.mock('../platform.js', () => ({ fetchTransaction: h.fetchTx, patchTransaction: h.patch, listTransactions: vi.fn(async () => []) }));
vi.mock('../stellar.js', () => ({ generateMemo: (id: string) => id.replace(/-/g, '').slice(0, 8).toUpperCase() }));
vi.mock('../adapters/index.js', () => ({ rate: { quote: h.rate }, kyc: { getStatus: h.kyc }, deposit: {}, payout: {} }));
vi.mock('../customerSession.js', () => ({
  requireCustomerSession: (req: any, _res: any, next: any) => { req.customerId = 'cust-1'; next(); },
  fetchCustomerWallets: h.wallets,
}));
vi.mock('../reflector/reader.js', async (orig) => ({ ...(await orig<typeof import('../reflector/reader.js')>()), ReflectorReader: class { inrPerUsdc = h.reference; }, sorobanSimulate: () => async () => { throw new Error('no net'); } }));

const ID = 'abcd1234-0000-0000-0000-000000000009';
const TREASURY = 'GBTREASURYTESTONLYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
let tdb: TestDb; let server: http.Server | undefined; let base = '';
async function boot(env: Record<string, string> = {}) {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  vi.resetModules(); delete process.env.PRICE_GUARD_MODE;
  Object.assign(process.env, { ASSET_CODE: 'USDC', ASSET_ISSUER_PUBLIC: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN', TREASURY_PUBLIC: TREASURY, PRICE_GUARD_MODE: 'advisory', ...env });
  const { customerApiRouter } = await import('../customerApi.js');
  const app = express(); app.use(express.json()); app.use('/', customerApiRouter);
  server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const get = () => fetch(`${base}/customer/withdraw/${ID}`);
const confirm = (body: unknown = { confirm: true }) => fetch(`${base}/customer/withdraw/${ID}/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const quotes = async () => (await tdb.pool.query('SELECT * FROM nordstern.withdrawal_quotes')).rows;
const ap = (o = {}) => ({ id: ID, kind: 'withdrawal', status: 'incomplete', amount_expected: { amount: '10' }, creator: { account: 'GMINE' }, destination_account: 'GMINE', ...o });

beforeAll(async () => { tdb = await startTestDb(); }, 180_000);
afterAll(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); await tdb.stop(); });
beforeEach(async () => {
  await tdb.pool.query('TRUNCATE nordstern.withdrawal_receipts, nordstern.withdrawal_quotes CASCADE');
  for (const m of Object.values(h)) m.mockReset();
  h.fetchTx.mockResolvedValue(ap()); h.patch.mockResolvedValue(undefined); h.wallets.mockResolvedValue(['GMINE']);
  h.rate.mockResolvedValue({ inrPerUsdc: '92.72', source: 'cmc', asOf: new Date().toISOString() });
  h.reference.mockResolvedValue({ ok: false, reason: 'rpc_error' });
});

describe('opening the native screen is read-only', () => {
  it('GET returns an INDICATIVE price, reveals NO treasury/memo, locks nothing, never touches the AP — however often it is called', async () => {
    await boot();
    for (let i = 0; i < 5; i++) {
      const body = await (await get()).json();
      expect(body).toMatchObject({ locked: false, amountUsdc: '10', indicative: { inrPerUsdc: '92.72', amountInr: '927.20' }, windowSeconds: 900 });
      expect(JSON.stringify(body)).not.toContain(TREASURY); expect(body).not.toHaveProperty('memo');
    }
    expect(await quotes()).toHaveLength(0); expect(h.patch).not.toHaveBeenCalled();
  });
  it('with the feed down it still answers (no price), and still locks nothing', async () => {
    await boot(); h.rate.mockRejectedValue(new Error('down'));
    const body = await (await get()).json();
    expect(body).toMatchObject({ locked: false, indicative: null }); expect(await quotes()).toHaveLength(0);
  });
});

describe('only the explicit confirmation locks', () => {
  it.each([[undefined], [{}], [{ confirm: false }], [{ confirm: 'true' }], [{ confirm: 1 }]])('POST without a literal confirm:true (%j) → 400, nothing locked', async (body) => {
    await boot();
    const r = await fetch(`${base}/customer/withdraw/${ID}/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? '{}' : JSON.stringify(body) });
    expect(r.status).toBe(400); expect(await quotes()).toHaveLength(0); expect(h.patch).not.toHaveBeenCalled();
  });
  it('confirm locks once, returns the instructions + locked terms, and registers the transfer with the AP; repeats are idempotent', async () => {
    await boot();
    const a = await (await confirm()).json(); const b = await (await confirm()).json();
    expect(a).toMatchObject({ locked: true, treasury: TREASURY, memo: 'ABCD1234', assetCode: 'USDC', quote: { amountUsdc: '10', inrPerUsdc: '92.72', feeInr: '0.00', amountInr: '927.20' } });
    expect(b.quote).toEqual(a.quote); expect(await quotes()).toHaveLength(1);
    expect(h.patch).toHaveBeenCalledWith(ID, { status: 'pending_user_transfer_start', memo: 'ABCD1234', memo_type: 'text' });
  });
  it('after confirming, GET shows the LOCKED terms (with instructions) and does not reprice, even with the feed down', async () => {
    await boot(); await confirm();
    h.rate.mockReset().mockRejectedValue(new Error('down'));
    const body = await (await get()).json();
    expect(body).toMatchObject({ locked: true, treasury: TREASURY, quote: { amountInr: '927.20' } });
  });
  it('feed down at confirm → 503, nothing locked, AP untouched', async () => {
    await boot(); h.rate.mockRejectedValue(new (await import('../adapters/rate/RateProvider.js')).RateUnavailableError('down'));
    const r = await confirm();
    expect(r.status).toBe(503); expect(await quotes()).toHaveLength(0); expect(h.patch).not.toHaveBeenCalled();
  });
  it('an expired quote cannot be revived and exposes no payment details', async () => {
    await boot();
    await tdb.pool.query(`INSERT INTO nordstern.withdrawal_quotes (transaction_id, amount_usdc, inr_per_usdc, gross_inr, fee_inr, amount_inr, rate_source, memo, locked_at, expires_at)
      VALUES ($1,'10','92.72','927.20','0.00','927.20','t','ABCD1234', now() - interval '30 minutes', now() - interval '15 minutes')`, [ID]);
    for (const r of [await get(), await confirm()]) { expect(r.status).toBe(410); expect(JSON.stringify(await r.json())).not.toContain(TREASURY); }
    expect(h.patch).not.toHaveBeenCalled();
  });
});

describe('ownership', () => {
  it("another customer's withdrawal is a 404 for both read and confirm", async () => {
    await boot(); h.wallets.mockResolvedValue(['GSOMEONEELSE']);
    expect((await get()).status).toBe(404); expect((await confirm()).status).toBe(404);
    expect(await quotes()).toHaveLength(0);
  });
  it('a deposit transaction id is not a withdrawal', async () => {
    await boot(); h.fetchTx.mockResolvedValue(ap({ kind: 'deposit' }));
    expect((await confirm()).status).toBe(404);
  });
});

describe('relayer ticket (gas sponsorship is only for authenticated customers, testnet only)', () => {
  const ticket = () => fetch(`${base}/customer/relayer-ticket`);
  it('off by default (no gateway configured) → 404', async () => { await boot(); expect((await ticket()).status).toBe(404); });
  it('configured → a short-lived HMAC ticket bound to the customer, in the gateway URL', async () => {
    await boot({ RELAYER_GATEWAY_URL: 'https://gw.example.com/', RELAYER_TICKET_SECRET: 'x'.repeat(40) });
    const b = await (await ticket()).json();
    expect(b.relayerUrl).toMatch(/^https:\/\/gw\.example\.com\/relay\/v1\.[\w-]+\.[\w-]+$/);
    const tk = b.relayerUrl.split('/relay/')[1] as string;
    const payload = JSON.parse(Buffer.from(tk.split('.')[1]!, 'base64url').toString());
    expect(payload).toMatchObject({ sub: 'cust-1', aud: 'relayer' }); expect(payload.exp - payload.iat).toBeLessThanOrEqual(900);
  });
  it('never on mainnet', async () => {
    await boot({ RELAYER_GATEWAY_URL: 'https://gw.example.com', RELAYER_TICKET_SECRET: 'x'.repeat(40), HORIZON_URL: 'https://horizon.stellar.org', STELLAR_NETWORK: 'PUBLIC', NETWORK_PASSPHRASE: 'Public Global Stellar Network ; September 2015' });
    expect((await ticket()).status).toBe(404);
  });
});
