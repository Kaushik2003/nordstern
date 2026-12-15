import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTestDb, type TestDb } from './_harness.js';
import type { HorizonLike } from '../qrpay/txValidator.js';

// The HTTP surface, deterministic: real Postgres, mock provider, scripted Horizon, mocked customer session + wallet list.
const h = vi.hoisted(() => ({ wallets: vi.fn(), who: { id: 'cust-1' } }));
vi.mock('../adapters/index.js', () => ({ rate: { quote: vi.fn() }, kyc: { getStatus: vi.fn() }, deposit: {}, payout: {} }));
vi.mock('../stellar.js', () => ({ generateMemo: (id: string) => id.slice(0, 8) }));
vi.mock('../platform.js', () => ({ listTransactions: vi.fn(async () => []), fetchTransaction: vi.fn(), patchTransaction: vi.fn() }));
vi.mock('../customerSession.js', () => ({ requireCustomerSession: (req: any, _r: any, next: any) => { req.customerId = h.who.id; next(); }, fetchCustomerWallets: h.wallets }));

const payer = Keypair.random(); const QR = '00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B';
let tdb: TestDb; let pool: Pool; let server: http.Server; let base = ''; let provider: any; let T = Date.parse('2026-12-12T10:00:00Z'); const clock = () => T;
const chain = new Map<string, any>();
const horizon: HorizonLike = {
  async getTransaction(hash) { const l = chain.get(hash); return l ? { successful: true, source_account: l.source, memo_type: 'text', memo: l.memo, ledger: 5, created_at: new Date(T).toISOString() } : null; },
  async getOperations(hash) { const l = chain.get(hash); return [{ type: 'payment', asset_code: 'USDC', asset_issuer: l.issuer, asset_type: 'credit_alphanum4', to: l.to, from: l.source, amount: l.amount }]; },
  async submit(xdr) { const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction; const op: any = tx.operations[0]; const hash = tx.hash().toString('hex'); chain.set(hash, { source: tx.source, memo: String(tx.memo.value), to: op.destination, amount: op.amount, issuer: op.asset.issuer }); return { hash, ledger: 5 }; },
};
const call = async (method: string, path: string, body?: unknown, who = 'cust-1') => { h.who.id = who; const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => ({})), headers: r.headers }; };
const KYC = { email: 'a@example.com', firstName: 'Sandbox', lastName: 'Tester', dateOfBirth: '1990-01-01', nationality: 'PH', type: 'PASSPORT', nationalId: 'SBX00000001', expiryDate: '2032-01-01', addressLine1: '1 Test St', city: 'Test City', countryOfResidence: 'PH', occupation: 'OCC1' };
const setup = async (who = 'cust-1') => (await call('POST', '/customer/pay/profile', { address: payer.publicKey(), kyc: KYC }, who));

beforeAll(async () => {
  process.env.QRPAY_ENABLED = 'true'; tdb = await startTestDb(); pool = tdb.pool;
  const S = await import('../qrpay/service.js'); const { MockQrPayProvider } = await import('../qrpay/mock.js'); provider = new MockQrPayProvider(); provider.now = clock; S.configureQrPay({ provider, horizon, now: clock });
  const { customerApiRouter } = await import('../customerApi.js'); const routes = await import('../qrpay/routes.js'); const { qrpayAdminRouter } = routes;
  const { makeRateLimits } = await import('../qrpay/rateLimit.js'); routes.rl.limit = makeRateLimits({ parsePerMin: 1e6, createPerMin: 1e6, refreshPerMin: 1e6, submitPerMin: 1e6, readPerMin: 1e6, customerProviderPerMin: 1e6, globalProviderPerMin: 1e6 });   // behaviour tests are not about throttling (see qrpay-ratelimit.test.ts)
  const app = express(); app.use(express.json()); app.use('/', customerApiRouter); app.use('/admin/qrpay', qrpayAdminRouter);
  server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 180_000);
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); await tdb?.stop(); });
beforeEach(async () => { await pool.query('TRUNCATE nordstern.qr_payment_events, nordstern.qr_payments, nordstern.qr_payers, nordstern.audit_logs RESTART IDENTITY CASCADE'); chain.clear(); T = Date.parse('2026-12-12T10:00:00Z'); provider.b = {}; provider.orders.clear(); provider.quotes.clear(); provider.calls = []; h.wallets.mockReset(); h.wallets.mockResolvedValue([payer.publicKey()]); });

describe('customer routes', () => {
  it('config advertises testnet + classic wallets + corridors (VN verified)', async () => {
    const r = await call('GET', '/customer/pay/config'); expect(r.status).toBe(200); expect(r.json).toMatchObject({ network: 'testnet', walletKinds: ['classic'], kycMode: 'sandbox_direct' }); expect(r.json.corridors.find((c: any) => c.country === 'VN').verified).toBe(true);
  });
  it('profile: only the customer\'s OWN proven classic wallet; KYC fields required; no KYC data ever echoed or stored', async () => {
    h.wallets.mockResolvedValue([]); expect((await call('POST', '/customer/pay/profile', { address: payer.publicKey(), kyc: KYC })).status).toBe(403);
    h.wallets.mockResolvedValue(['CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']); expect((await call('POST', '/customer/pay/profile', { address: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', kyc: KYC })).status).toBe(400);
    h.wallets.mockResolvedValue([payer.publicKey()]); expect((await call('POST', '/customer/pay/profile', { address: payer.publicKey(), kyc: { ...KYC, firstName: '' } })).status).toBe(400);
    const ok = await setup(); expect(ok.status).toBe(200); expect(ok.json).toMatchObject({ registered: true, kycStatus: 'APPROVED' }); expect(JSON.stringify(ok.json)).not.toContain('SBX00000001');
    const all = JSON.stringify((await pool.query('SELECT * FROM nordstern.qr_payers')).rows); for (const v of ['SBX00000001', 'a@example.com', 'Tester']) expect(all).not.toContain(v);
  });
  it('parse + create + view + submit + refresh to completed; the view carries the exact amount, destination, fees and the payment window', async () => {
    await setup(); const p = await call('POST', '/customer/pay/parse', { qr: QR, country: 'VN' }); expect(p.json).toMatchObject({ country: 'VN', currency: 'VND', beneficiary: 'MOCK BENEFICIARY' });
    const c = await call('POST', '/customer/pay/payments', { qr: QR, fiatAmount: 50000, country: 'VN', payerAddress: payer.publicKey() }); expect(c.status).toBe(201);
    expect(c.json).toMatchObject({ state: 'awaiting_payment', canPay: true, fiatCurrency: 'VND', destination: { beneficiary: 'MOCK BENEFICIARY', accountMasked: '••••0018' } }); expect(c.json.usdcAmount).toMatch(/^\d+\.\d{7}$/); expect(c.json.remainingSec).toBeGreaterThan(170);
    expect(JSON.stringify(c.json)).not.toMatch(/GAIAN|secret|signature/i);
    const tx = TransactionBuilder.fromXDR(c.json.xdrToSign, Networks.TESTNET) as Transaction; tx.sign(payer);
    const s = await call('POST', `/customer/pay/payments/${c.json.id}/submit`, { signedXdr: tx.toXDR() }); expect(s.status).toBe(200); expect(s.json.state).toBe('submitted'); expect(s.json.xdrToSign).toBeNull();
    let v = s.json; for (let i = 0; i < 6 && v.state !== 'completed'; i++) v = (await call('POST', `/customer/pay/payments/${c.json.id}/refresh`)).json; expect(v.state).toBe('completed');
    expect((await call('GET', '/customer/pay/payments')).json.payments).toHaveLength(1);
  });
  it('errors are mapped: 429 with Retry-After, 400 for a bad amount / tampered submission, 409 for expired windows, 404 for other customers', async () => {
    await setup(); provider.b.placeOrder = 'rate_limited';
    const rl = await call('POST', '/customer/pay/payments', { qr: QR, fiatAmount: 50000, country: 'VN', payerAddress: payer.publicKey() }); expect(rl.status).toBe(429); expect(rl.headers.get('retry-after')).toBe('12'); expect(rl.json.retryAfterSec).toBe(12);
    T += 13_000; provider.b.placeOrder = 'ok';
    expect((await call('POST', '/customer/pay/payments', { qr: QR, fiatAmount: -5, country: 'VN', payerAddress: payer.publicKey() })).status).toBe(400);
    expect((await call('POST', '/customer/pay/payments', { qr: QR, fiatAmount: 5, country: 'XX', payerAddress: payer.publicKey() })).status).toBe(400);
    const c = await call('POST', '/customer/pay/payments', { qr: QR, fiatAmount: 50000, country: 'VN', payerAddress: payer.publicKey() }); expect(c.status).toBe(201);
    expect((await call('POST', `/customer/pay/payments/${c.json.id}/submit`, { signedXdr: 'AAAA' })).status).toBe(400);
    expect((await call('GET', `/customer/pay/payments/${c.json.id}`, undefined, 'cust-2')).status).toBe(404); expect((await call('POST', `/customer/pay/payments/${c.json.id}/submit`, { signedXdr: 'x' }, 'cust-2')).status).toBe(404);
    T += 175_000; const late = await call('GET', `/customer/pay/payments/${c.json.id}`); expect(late.json).toMatchObject({ canPay: false, xdrToSign: null }); expect(late.json.message).toMatch(/Do not pay|about to expire/);
    const x = TransactionBuilder.fromXDR((await pool.query('SELECT unsigned_xdr FROM nordstern.qr_payments WHERE unsigned_xdr IS NOT NULL')).rows[0].unsigned_xdr, Networks.TESTNET) as Transaction; x.sign(payer);
    expect((await call('POST', `/customer/pay/payments/${c.json.id}/submit`, { signedXdr: x.toXDR() })).status).toBe(409);
  });
  it('is invisible (404) when the capability is disabled', async () => {
    process.env.QRPAY_ENABLED = 'false'; try { expect((await call('GET', '/customer/pay/config')).status).toBe(404); expect((await call('GET', '/admin/qrpay/health')).status).toBe(404); } finally { process.env.QRPAY_ENABLED = 'true'; }
  });
});

describe('operator routes', () => {
  async function review() { await setup(); provider.b.verify = 'fail'; const c = await call('POST', '/customer/pay/payments', { qr: QR, fiatAmount: 50000, country: 'VN', payerAddress: payer.publicKey() }); const tx = TransactionBuilder.fromXDR(c.json.xdrToSign, Networks.TESTNET) as Transaction; tx.sign(payer); await call('POST', `/customer/pay/payments/${c.json.id}/submit`, { signedXdr: tx.toXDR() }); for (let i = 0; i < 4; i++) await call('POST', '/admin/qrpay/reconcile'); return c.json.id as string; }
  it('lists payments without any signing material, shows detail with the event timeline, health, and the review queue', async () => {
    const id = await review(); const list = await call('GET', '/admin/qrpay/payments'); expect(list.json.payments[0].id).toBe(id); const text = JSON.stringify(list.json); expect(text).not.toMatch(/unsigned_xdr|signed_xdr|qr_hash/);
    const d = await call('GET', `/admin/qrpay/payments/${id}`); expect(d.json.events.map((e: any) => e.kind)).toEqual(expect.arrayContaining(['claimed', 'order_created', 'onchain_confirmed', 'review']));
    const rv = await call('GET', '/admin/qrpay/reviews'); expect(rv.json.reviews[0]).toMatchObject({ id, reason: 'funds_sent_provider_failed' }); expect(rv.json.decisions).toContain('refunded_externally');
    const hl = await call('GET', '/admin/qrpay/health'); expect(hl.json).toMatchObject({ enabled: true, network: 'testnet', review: 1, provider: 'mock' }); expect(hl.json.lastReconcile).toBeTruthy();
  });
  it('resolution needs a decision, a reason and a note, and is audited once', async () => {
    const id = await review(); expect((await call('POST', `/admin/qrpay/payments/${id}/resolve`, { decision: 'refunded_externally', reason: '', note: 'x' })).status).toBe(400);
    expect((await call('POST', `/admin/qrpay/payments/${id}/resolve`, { decision: 'bogus', reason: 'r', note: 'long enough note here' })).status).toBe(400);
    const ok = await call('POST', `/admin/qrpay/payments/${id}/resolve`, { decision: 'refunded_externally', reason: 'support_ticket', note: 'Refunded off-platform by provider support' }); expect(ok.status).toBe(200);
    expect((await pool.query(`SELECT action FROM nordstern.audit_logs`)).rows.map((r) => r.action)).toEqual(['qrpay.review.resolved']);
    expect((await call('POST', `/admin/qrpay/payments/${id}/resolve`, { decision: 'refunded_externally', reason: 'again', note: 'a second attempt at it' })).status).toBe(409);
  });
});
