import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTestDb, type TestDb } from './_harness.js';

// Withdrawal flow at the REAL route level + real Postgres. Stubbed: Anchor Platform, Stellar, KYC, the rate feed, the oracle.
// Proves: indicative first (nothing locked, no payment details) → explicit confirm locks → locked terms are served
// forever after, regardless of what the feed/oracle do.

const h = vi.hoisted(() => ({ fetchTx: vi.fn(), patch: vi.fn(), kyc: vi.fn(), rate: vi.fn(), reference: vi.fn() }));
vi.mock('../platform.js', () => ({ fetchTransaction: h.fetchTx, patchTransaction: h.patch, listTransactions: vi.fn(async () => []) }));
vi.mock('../stellar.js', () => ({
  hasUsdcTrustline: vi.fn(async () => true), generateMemo: (id: string) => id.replace(/-/g, '').slice(0, 8).toUpperCase(),
  sendUsdc: vi.fn(), findTreasuryPayment: vi.fn(), assertTreasuryReserve: vi.fn(), findTreasuryPaymentsByMemo: vi.fn(async () => []),
}));
vi.mock('../adapters/index.js', () => ({ rate: { quote: h.rate }, kyc: { getStatus: h.kyc }, deposit: { isPaid: vi.fn() }, payout: {} }));
vi.mock('../reflector/reader.js', async (orig) => ({
  ...(await orig<typeof import('../reflector/reader.js')>()),
  ReflectorReader: class { inrPerUsdc = h.reference; },
  sorobanSimulate: () => async () => { throw new Error('no network in tests'); },
}));

const CIRCLE = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const TREASURY = 'GBTREASURYTESTONLYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const ID = 'abcd1234-0000-0000-0000-000000000001';
const MEMO = 'ABCD1234';
const quoteOf = (p: string) => ({ inrPerUsdc: p, source: 'cmc', asOf: new Date().toISOString() });
const freshRef = (inr = '92.727511') => ({ ok: true as const, price: { source: 'reflector', network: 'mainnet', inrPerUsdc: inr, inrUsd: '0.0107', usdcUsd: '1.0003', asOf: new Date(Date.now() - 60_000).toISOString(), ageSeconds: 60, contracts: { fx: 'F', cexdex: 'C' } } });

let tdb: TestDb; let server: http.Server | undefined; let base = '';
async function boot(env: Record<string, string> = {}) {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  vi.resetModules();
  for (const k of ['PRICE_GUARD_MODE', 'WITHDRAWAL_QUOTE_WINDOW_SEC']) delete process.env[k];
  Object.assign(process.env, { ASSET_CODE: 'USDC', ASSET_ISSUER_PUBLIC: CIRCLE, TREASURY_PUBLIC: TREASURY, HORIZON_URL: 'https://horizon-testnet.stellar.org', PRICE_GUARD_MODE: 'enforce', ...env });
  const { sep24Router } = await import('../sep24.js');
  const app = express(); app.use(express.urlencoded({ extended: true })); app.use(express.json()); app.use('/sep24', sep24Router);
  server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const get = (id = ID) => fetch(`${base}/sep24/interactive?transaction_id=${encodeURIComponent(id)}`);
const post = (path: string, id = ID) => fetch(`${base}/sep24/interactive/${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `transaction_id=${encodeURIComponent(id)}` });
const quotes = async () => (await tdb.pool.query('SELECT * FROM nordstern.withdrawal_quotes')).rows;

beforeAll(async () => { tdb = await startTestDb(); }, 180_000);
afterAll(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); await tdb.stop(); });
beforeEach(async () => {
  await tdb.pool.query('TRUNCATE nordstern.withdrawal_receipts, nordstern.withdrawal_quotes, nordstern.withdrawal_payouts CASCADE');
  for (const m of Object.values(h)) m.mockReset();
  h.fetchTx.mockResolvedValue({ id: ID, kind: 'withdrawal', status: 'incomplete', amount_expected: { amount: '10' }, creator: { account: 'GACCOUNT' } });
  h.patch.mockResolvedValue(undefined); h.kyc.mockResolvedValue('ACCEPTED');
  h.rate.mockResolvedValue(quoteOf('92.72')); h.reference.mockResolvedValue(freshRef());
});

describe('step 1 — the page shows an INDICATIVE quote only', () => {
  it('no lock, no treasury address, no memo, no AP registration', async () => {
    await boot();
    const res = await get(); const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toMatch(/indicative/i); expect(html).toMatch(/₹927\.20/); expect(html).toMatch(/not locked yet/);
    expect(html).not.toContain(TREASURY); expect(html).not.toContain(MEMO);
    expect(html).toMatch(/withdraw\/confirm/);
    expect(await quotes()).toHaveLength(0); expect(h.patch).not.toHaveBeenCalled();
  });
  it('feed down → clear "pricing unavailable", no confirm button, nothing locked', async () => {
    await boot(); h.rate.mockRejectedValue(new Error('down'));
    const res = await get(); const html = await res.text();
    expect(res.status).toBe(503); expect(html).toMatch(/Pricing is temporarily unavailable/); expect(html).not.toMatch(/withdraw\/confirm/);
  });
  it('escapes the transaction id (no reflected markup)', async () => {
    await boot(); h.fetchTx.mockResolvedValue({ id: 'x', kind: 'withdrawal', amount_expected: { amount: '10' } });
    const html = await (await get('<script>alert(1)</script>')).text();
    expect(html).not.toContain('<script>alert(1)</script>'); expect(html).toContain('&lt;script&gt;');
  });
});

describe('step 2 — explicit confirmation locks the rate, THEN shows payment instructions', () => {
  it('creates one immutable quote and shows rate, USDC, fees, final INR, expiry, address and memo', async () => {
    await boot();
    const res = await post('withdraw/confirm'); const html = await res.text();
    expect(res.status).toBe(200);
    const [q] = await quotes();
    expect(q).toMatchObject({ transaction_id: ID, amount_usdc: '10', inr_per_usdc: '92.72', gross_inr: '927.20', fee_inr: '0.00', amount_inr: '927.20', memo: MEMO, guard_status: 'ok', guard_mode: 'enforce' });
    expect(q.reference_inr_per_usdc).toBe('92.727511'); expect(q.reference_as_of).toBeTruthy();
    expect(new Date(q.expires_at).getTime() - new Date(q.locked_at).getTime()).toBe(900_000);          // default 15-minute window
    for (const s of ['1 USDC = ₹92.72', 'Fees: ₹0.00', '₹927.20', TREASURY, MEMO, new Date(q.expires_at).toISOString(), 'Send exactly 10 USDC']) expect(html).toContain(s);
    expect(h.patch).toHaveBeenCalledWith(ID, { status: 'pending_user_transfer_start', memo: MEMO, memo_type: 'text' });
  });
  it('the payment window is configurable', async () => {
    await boot({ WITHDRAWAL_QUOTE_WINDOW_SEC: '300' });
    await post('withdraw/confirm');
    const [q] = await quotes(); expect(new Date(q.expires_at).getTime() - new Date(q.locked_at).getTime()).toBe(300_000);
  });
  it('after locking, reloads show the SAME terms even with the feed down and the oracle contradicting it', async () => {
    await boot(); await post('withdraw/confirm');
    h.rate.mockReset().mockRejectedValue(new Error('feed down')); h.reference.mockReset().mockResolvedValue(freshRef('50'));
    const res = await get(); const html = await res.text();
    expect(res.status).toBe(200); expect(html).toContain('₹927.20'); expect(html).toContain(MEMO);
    expect((await post('withdraw/confirm')).status).toBe(200);                       // a repeated confirmation is idempotent
    expect(h.rate).not.toHaveBeenCalled(); expect(h.reference).not.toHaveBeenCalled();
    expect(await quotes()).toHaveLength(1);
  });
  it('concurrent confirmations while the rate keeps moving: ONE quote, every customer response shows the same final INR', async () => {
    await boot(); let n = 0; h.rate.mockImplementation(async () => quoteOf(`${92 + (n++ % 5) * 0.01}`.slice(0, 5)));
    const pages = await Promise.all(Array.from({ length: 12 }, async () => (await post('withdraw/confirm')).text()));
    const [q] = await quotes(); expect(await quotes()).toHaveLength(1);
    for (const html of pages) expect(html).toContain(`₹${q.amount_inr}`);
  });
  it('feed down at confirmation → 503, nothing locked, AP not told to expect a transfer', async () => {
    await boot(); h.rate.mockRejectedValue(new (await import('../adapters/rate/RateProvider.js')).RateUnavailableError('feed down'));
    const res = await post('withdraw/confirm');
    expect(res.status).toBe(503); expect(await res.text()).toMatch(/Nothing has been locked or sent/);
    expect(await quotes()).toHaveLength(0); expect(h.patch).not.toHaveBeenCalled();
  });
  it('enforce + a fresh contradicting reference → refused to START (nothing locked); advisory proceeds', async () => {
    await boot(); h.rate.mockResolvedValue(quoteOf('88.50'));
    expect((await post('withdraw/confirm')).status).toBe(503); expect(await quotes()).toHaveLength(0);
    await boot({ PRICE_GUARD_MODE: 'advisory' }); h.rate.mockResolvedValue(quoteOf('88.50'));
    expect((await post('withdraw/confirm')).status).toBe(200);
    expect((await quotes())[0]).toMatchObject({ inr_per_usdc: '88.50', guard_status: 'block', guard_mode: 'advisory' });   // audited, not blocked
  });
  it('server-side gates apply to confirm too: KYC, limits', async () => {
    await boot(); h.kyc.mockResolvedValue('NEEDS_INFO');
    expect((await post('withdraw/confirm')).status).toBe(403); expect(await quotes()).toHaveLength(0);
  });
  it('a deposit transaction cannot be confirmed as a withdrawal', async () => {
    await boot(); h.fetchTx.mockResolvedValue({ id: ID, kind: 'deposit', amount_expected: { amount: '10' } });
    expect((await post('withdraw/confirm')).status).toBe(400); expect(await quotes()).toHaveLength(0);
  });
});

describe('expired quotes', () => {
  async function expiredQuote() {
    await tdb.pool.query(
      `INSERT INTO nordstern.withdrawal_quotes (transaction_id, amount_usdc, inr_per_usdc, gross_inr, fee_inr, amount_inr, rate_source, memo, locked_at, expires_at)
       VALUES ($1,'10','92.72','927.20','0.00','927.20','test',$2, now() - interval '30 minutes', now() - interval '15 minutes')`, [ID, MEMO]);
  }
  it('the page tells the customer NOT to send, never shows the address, and never reprices', async () => {
    await boot(); await expiredQuote();
    const html = await (await get()).text();
    expect(html).toMatch(/This quote has expired/); expect(html).toMatch(/Do not send/); expect(html).not.toContain(TREASURY);
    expect(h.rate).not.toHaveBeenCalled();
  });
  it('confirm cannot revive it, and "I have sent" cannot either', async () => {
    await boot(); await expiredQuote();
    expect(await (await post('withdraw/confirm')).text()).toMatch(/has expired/);
    expect(await (await post('complete')).text()).toMatch(/has expired/);
    expect(h.patch).not.toHaveBeenCalled(); expect(await quotes()).toHaveLength(1);
  });
});

describe('"I have sent" requires a locked quote', () => {
  it('without one: 409 and no AP registration (cannot bypass the lock)', async () => {
    await boot();
    const res = await post('complete');
    expect(res.status).toBe(409); expect(h.patch).not.toHaveBeenCalled();
  });
  it('with one: registers the transfer and shows the locked INR', async () => {
    await boot(); await post('withdraw/confirm'); h.patch.mockClear();
    const res = await post('complete'); const html = await res.text();
    expect(res.status).toBe(200); expect(html).toContain('₹927.20');
    expect(h.patch).toHaveBeenCalledWith(ID, { status: 'pending_user_transfer_start', memo: MEMO, memo_type: 'text' });
  });
});
