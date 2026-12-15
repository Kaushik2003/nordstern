import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTestDb, type TestDb } from './_harness.js';

// ─── R3 acceptance, at the REAL ROUTE level ─────────────────────────────────────────
// Real Express routers + real Postgres. Stubbed: the external boundaries only (Anchor Platform, Stellar, KYC,
// the payment provider, the anchor's rate feed, and the oracle reader). We assert on observable behaviour:
// what the customer sees, and whether an order was minted / which price it was minted with.

const h = vi.hoisted(() => ({
  fetchTransaction: vi.fn(),
  kycStatus: vi.fn(),
  hasTrustline: vi.fn(),
  rateQuote: vi.fn(),
  reference: vi.fn(),
  createOrder: vi.fn(),
  wouldMint: vi.fn(),
  sacReady: vi.fn(),
}));

vi.mock('../platform.js', () => ({ fetchTransaction: h.fetchTransaction, patchTransaction: vi.fn(), listTransactions: vi.fn(async () => []) }));
vi.mock('../stellar.js', () => ({
  isContractAccount: (a: string) => a.startsWith('C'), assetContractReady: h.sacReady,
  hasUsdcTrustline: h.hasTrustline, generateMemo: (id: string) => `m-${id}`.slice(0, 28),
  sendUsdc: vi.fn(), findTreasuryPayment: vi.fn(), assertTreasuryReserve: vi.fn(),
}));
vi.mock('../adapters/index.js', () => ({
  rate: { quote: h.rateQuote },
  kyc: { getStatus: h.kycStatus },
  deposit: { createOrder: h.createOrder, wouldMintOrder: h.wouldMint, instructions: vi.fn(), isPaid: vi.fn() },
}));
vi.mock('../reflector/reader.js', async (orig) => ({
  ...(await orig<typeof import('../reflector/reader.js')>()),
  ReflectorReader: class { inrPerUsdc = h.reference; },
  sorobanSimulate: () => async () => { throw new Error('no network in tests'); },
}));

const CIRCLE = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const DEST = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const PRIMARY = '92.72';
const freshRef = (o: { inrPerUsdc?: string; usdcUsd?: string; ageSec?: number } = {}) => ({
  ok: true as const,
  price: { source: 'reflector', network: 'mainnet', inrPerUsdc: o.inrPerUsdc ?? '92.727511', inrUsd: '0.01078776031745', usdcUsd: o.usdcUsd ?? '1.00032216240192',
    asOf: new Date(Date.now() - (o.ageSec ?? 120) * 1000).toISOString(), ageSeconds: o.ageSec ?? 120, contracts: { fx: 'F', cexdex: 'C' } },
});
const ORDER = { orderId: 'order_X', keyId: 'rzp_test_x', amountPaise: 97356, currency: 'INR', inrAmount: '973.56', inrPerUsdc: PRIMARY, rateSource: 'cmc', name: 'Test' };

let tdb: TestDb;
let server: http.Server | undefined;
let base = '';

/** Boot the real routers with a given guard configuration (config is read at import, so re-import per scenario). */
async function boot(env: Record<string, string> = {}) {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  vi.resetModules();
  for (const k of ['PRICE_GUARD_MODE', 'FEE_PROVIDER', 'HORIZON_URL', 'ASSET_ISSUER_PUBLIC']) delete process.env[k];
  Object.assign(process.env, { ASSET_CODE: 'USDC', ASSET_ISSUER_PUBLIC: CIRCLE, HORIZON_URL: 'https://horizon-testnet.stellar.org', PRICE_GUARD_MODE: 'enforce', ...env });
  const { sep24Router } = await import('../sep24.js');
  const { walletRouter } = await import('../walletApi.js');
  const app = express();
  app.use(express.urlencoded({ extended: true })); app.use(express.json());
  app.use('/sep24', sep24Router); app.use('/', walletRouter);
  server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const page = () => fetch(`${base}/sep24/interactive?transaction_id=tx1`);

beforeAll(async () => { tdb = await startTestDb(); });
afterAll(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); await tdb.stop(); });
beforeEach(() => {
  for (const m of Object.values(h)) m.mockReset();
  h.fetchTransaction.mockResolvedValue({ id: 'tx1', kind: 'deposit', amount_expected: { amount: '10.5' }, destination_account: DEST, creator: { account: DEST } });
  h.kycStatus.mockResolvedValue('ACCEPTED');
  h.hasTrustline.mockResolvedValue(true);
  h.rateQuote.mockResolvedValue({ inrPerUsdc: PRIMARY, source: 'cmc', asOf: new Date().toISOString() });
  h.reference.mockResolvedValue(freshRef());
  h.wouldMint.mockResolvedValue(true);
  h.createOrder.mockResolvedValue(ORDER);
  h.sacReady.mockResolvedValue(true);
});

describe('new deposit order — the guard gates CREATION only', () => {
  it('agreeing rates: the order is minted with the ANCHOR\'s own rate, in exact decimal maths', async () => {
    await boot();
    const res = await page();
    expect(res.status).toBe(200);
    expect(h.createOrder).toHaveBeenCalledTimes(1);
    expect(h.createOrder.mock.calls[0]![0]).toMatchObject({ transactionId: 'tx1', usdcAmount: '10.5', inrAmount: '973.56', inrPerUsdc: PRIMARY, rateSource: 'cmc' });   // 10.5 × 92.72
    expect(h.createOrder.mock.calls[0]![0].audit).toMatchObject({ referenceInrPerUsdc: '92.727511', guardStatus: 'ok', guardMode: 'enforce' });   // R5: audit only, never the price
  });

  it('enforce + FRESH reference that contradicts the rate by >3% → no order is created; the customer is told nothing was charged', async () => {
    await boot();
    h.rateQuote.mockResolvedValue({ inrPerUsdc: '88.50', source: 'cmc', asOf: new Date().toISOString() });
    const res = await page();
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).toMatch(/Deposits are paused for a price check/); expect(text).toMatch(/Nothing has been charged/);
    expect(h.createOrder).not.toHaveBeenCalled();
  });

  it('enforce + USDC depeg (fresh reference) → refused to START', async () => {
    await boot();
    h.reference.mockResolvedValue(freshRef({ usdcUsd: '0.9700' }));
    expect((await page()).status).toBe(503);
    expect(h.createOrder).not.toHaveBeenCalled();
  });

  it('advisory (the default) NEVER blocks, even with a contradicting reference', async () => {
    await boot({ PRICE_GUARD_MODE: 'advisory' });
    h.rateQuote.mockResolvedValue({ inrPerUsdc: '88.50', source: 'cmc', asOf: new Date().toISOString() });
    expect((await page()).status).toBe(200);
    expect(h.createOrder).toHaveBeenCalledTimes(1);
    expect(h.createOrder.mock.calls[0]![0].inrPerUsdc).toBe('88.50');         // priced from the anchor's own rate, whatever the oracle says
  });

  it('an unset or unrecognised PRICE_GUARD_MODE falls back to advisory, never to enforce', async () => {
    for (const mode of ['', 'banana', 'ENFORCE ']) {
      await boot({ PRICE_GUARD_MODE: mode });
      h.createOrder.mockClear(); h.rateQuote.mockResolvedValue({ inrPerUsdc: '88.50', source: 'cmc', asOf: new Date().toISOString() });
      expect((await page()).status, JSON.stringify(mode)).toBe(200);
    }
  });

  it('mode off never consults the oracle', async () => {
    await boot({ PRICE_GUARD_MODE: 'off' });
    expect((await page()).status).toBe(200);
    expect(h.reference).not.toHaveBeenCalled();
  });
});

describe('oracle trouble can never stop a deposit', () => {
  it.each([
    ['the oracle is down', { ok: false, reason: 'rpc_error' }],
    ['the oracle has no price', { ok: false, reason: 'no_price' }],
    ['the oracle data is 11 minutes old (even if it disagrees wildly)', freshRef({ ageSec: 660, inrPerUsdc: '50' })],
  ])('enforce + %s → the order proceeds at the anchor\'s own rate', async (_n, ref) => {
    await boot();
    h.reference.mockResolvedValue(ref);
    h.rateQuote.mockResolvedValue({ inrPerUsdc: '88.50', source: 'cmc', asOf: new Date().toISOString() });   // would be a block with a FRESH reference
    expect((await page()).status).toBe(200);
    expect(h.createOrder.mock.calls[0]![0].inrPerUsdc).toBe('88.50');
  });
  it('an oracle reader that THROWS is contained', async () => {
    await boot();
    h.reference.mockRejectedValue(new Error('rpc exploded'));
    expect((await page()).status).toBe(200);
  });
});

describe('an EXISTING order is untouched by the feed, the oracle and the guard', () => {
  beforeEach(() => { h.wouldMint.mockResolvedValue(false); });
  it('enforce + a contradicting fresh reference + the anchor feed DOWN: the locked order is still served', async () => {
    await boot();
    h.rateQuote.mockRejectedValue(Object.assign(new Error('feed down'), { name: 'RateUnavailableError' }));
    h.reference.mockResolvedValue(freshRef({ usdcUsd: '0.80' }));              // a catastrophic depeg
    const res = await page();
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/₹973\.56/);                              // the locked amount from the existing order
    expect(h.rateQuote).not.toHaveBeenCalled();                                // it never even asked for a price…
    expect(h.reference).not.toHaveBeenCalled();                                // …or consulted the oracle
    expect(h.createOrder.mock.calls[0]![0]).not.toHaveProperty('inrAmount');   // createOrder was given NO price to (re)mint with
  });
});

describe('the anchor\'s own feed being down (there is no constant fallback)', () => {
  it('a NEW order is refused cleanly with a 503 — no order, no hang', async () => {
    await boot();
    h.rateQuote.mockRejectedValue(new (await import('../adapters/rate/RateProvider.js')).RateUnavailableError('feed down'));
    const res = await page();
    expect(res.status).toBe(503);
    expect(await res.text()).toMatch(/Pricing is temporarily unavailable/);
    expect(h.createOrder).not.toHaveBeenCalled();
    expect(h.reference).not.toHaveBeenCalled();
  });
});

describe('applicability: the reference is only used where it describes the anchor\'s asset', () => {
  it('a fixed-price custom token is not_applicable: never consulted, never blocked', async () => {
    await boot({ FEE_PROVIDER: 'mock-fixed' });
    h.rateQuote.mockResolvedValue({ inrPerUsdc: '5.00', source: 'mock', asOf: new Date().toISOString() });
    expect((await page()).status).toBe(200);
    expect(h.reference).not.toHaveBeenCalled();
  });
  it('a MAINNET anchor whose "USDC" is not Circle\'s is not_applicable', async () => {
    await boot({ HORIZON_URL: 'https://horizon.stellar.org', ASSET_ISSUER_PUBLIC: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' });
    h.rateQuote.mockResolvedValue({ inrPerUsdc: '50', source: 'cmc', asOf: new Date().toISOString() });
    expect((await page()).status).toBe(200);
    expect(h.reference).not.toHaveBeenCalled();
  });
  it('a MAINNET anchor with Circle USDC IS checked', async () => {
    await boot({ HORIZON_URL: 'https://horizon.stellar.org' });
    h.rateQuote.mockResolvedValue({ inrPerUsdc: '50', source: 'cmc', asOf: new Date().toISOString() });
    expect((await page()).status).toBe(503);
  });
  it('a TESTNET anchor (test USDC) may use the mainnet reference, clearly labelled', async () => {
    await boot({ ASSET_ISSUER_PUBLIC: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' });
    expect((await page()).status).toBe(200);
    expect(h.reference).toHaveBeenCalled();
    const q = await (await fetch(`${base}/api/quote?amount=1`)).json();
    expect(q.reference).toMatchObject({ role: 'reference_only', referenceNetwork: 'mainnet', anchorNetwork: 'testnet' });
    expect(q.reference.note).toMatch(/Not an executable price/);
  });
});

describe('GET /api/quote — indicative, additive, never blocked by the guard', () => {
  it('keeps the existing fields (with exact maths) and ADDS reference + guard', async () => {
    await boot();
    const body = await (await fetch(`${base}/api/quote?amount=10.5&side=buy`)).json();
    expect(body).toMatchObject({ assetCode: 'USDC', assetIssuer: CIRCLE, inrPerUnit: '92.72', source: 'cmc', assetAmount: '10.50', inrAmount: '973.56', side: 'buy' });
    expect(body.reference).toMatchObject({ source: 'reflector', role: 'reference_only', inrPerUsdc: '92.727511' });
    expect(body.guard).toMatchObject({ status: 'ok', mode: 'enforce', blocked: false });
  });
  it('a blocking verdict is metadata only: the quote is still served (HTTP 200)', async () => {
    await boot();
    h.rateQuote.mockResolvedValue({ inrPerUsdc: '88.50', source: 'cmc', asOf: new Date().toISOString() });
    const res = await fetch(`${base}/api/quote?amount=1`);
    expect(res.status).toBe(200);
    expect((await res.json()).guard).toMatchObject({ status: 'block', blocked: true });
  });
  it('oracle down → reference null, guard degraded, same price', async () => {
    await boot();
    h.reference.mockResolvedValue({ ok: false, reason: 'timeout' });
    const body = await (await fetch(`${base}/api/quote?amount=2`)).json();
    expect(body.reference).toBeNull(); expect(body.guard.status).toBe('degraded'); expect(body.inrPerUnit).toBe('92.72'); expect(body.inrAmount).toBe('185.44');
  });
  it('flags a stale-cache primary, and surfaces the anchor\'s feed failure as 502 (no invented rate)', async () => {
    await boot();
    h.rateQuote.mockResolvedValue({ inrPerUsdc: PRIMARY, source: 'cmc (stale)', asOf: new Date().toISOString(), stale: true });
    expect((await (await fetch(`${base}/api/quote?amount=1`)).json()).stale).toBe(true);
    h.rateQuote.mockRejectedValue(new Error('feed down'));
    expect((await fetch(`${base}/api/quote?amount=1`)).status).toBe(502);
  });
  it('bad amounts do not crash or produce NaN', async () => {
    await boot();
    for (const a of ['abc', '-3', '', '1e400']) {
      const body = await (await fetch(`${base}/api/quote?amount=${a}`)).json();
      expect(body.inrAmount, a).toBeUndefined();
    }
  });
});

describe('R7 — the console can change the guard at runtime (no restart)', () => {
  it('advisory → enforce via savePolicy: the very next NEW order is refused; back to advisory: allowed again', async () => {
    await boot({ PRICE_GUARD_MODE: 'advisory' });
    h.rateQuote.mockResolvedValue({ inrPerUsdc: '88.50', source: 'cmc', asOf: new Date().toISOString() });
    expect((await page()).status).toBe(200);
    const C = await import('../priceGuardConfig.js');
    const who = { actor: { id: 'op', role: 'owner' }, reason: 'go_live', note: 'switching to enforcement for launch' };
    await C.savePolicy({ mode: 'enforce' }, who);
    h.createOrder.mockClear();
    expect((await page()).status).toBe(503); expect(h.createOrder).not.toHaveBeenCalled();
    await C.savePolicy({ mode: 'advisory' }, who);
    expect((await page()).status).toBe(200);
  });
});


describe('smart-wallet (contract account) deposits: never take fiat for an asset that cannot be delivered', () => {
  const WALLET = 'C' + 'A'.repeat(55);
  const asWallet = () => h.fetchTransaction.mockResolvedValue({ id: 'tx1', kind: 'deposit', amount_expected: { amount: '10.5' }, destination_account: WALLET, creator: { account: WALLET } });
  it('the asset contract (SAC) is NOT deployed → 503 before any order exists; nothing is charged', async () => {
    await boot(); asWallet(); h.sacReady.mockResolvedValue(false);
    const res = await page();
    expect(res.status).toBe(503); expect(await res.text()).toMatch(/Nothing has been charged/);
    expect(h.createOrder).not.toHaveBeenCalled(); expect(h.rateQuote).not.toHaveBeenCalled(); expect(h.reference).not.toHaveBeenCalled();
  });
  it('a failed availability lookup is treated as not ready (fail closed)', async () => {
    await boot(); asWallet(); h.sacReady.mockResolvedValue(false);                       // assetContractReady returns false on any lookup error
    expect((await page()).status).toBe(503); expect(h.createOrder).not.toHaveBeenCalled();
  });
  it('SAC deployed → the deposit proceeds exactly as for a classic wallet', async () => {
    await boot(); asWallet();
    const res = await page();
    expect(res.status).toBe(200); expect(h.createOrder).toHaveBeenCalledTimes(1);
  });
  it('classic destinations are not affected by the SAC check at all', async () => {
    await boot(); h.sacReady.mockResolvedValue(false);
    expect((await page()).status).toBe(200); expect(h.sacReady).not.toHaveBeenCalled();
  });
});
