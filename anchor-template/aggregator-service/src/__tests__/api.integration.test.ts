import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Dev-like config: private hosts allowed so the fake anchor on 127.0.0.1 is reachable.
vi.hoisted(() => {
  process.env.STELLAR_NETWORK = 'TESTNET';
  process.env.AGGREGATOR_SERVICE_SECRET = 'test-secret-value';
  process.env.ALLOW_PRIVATE_ANCHOR_HOSTS = 'true';
  process.env.RATE_LIMIT_PER_MIN = '10000';
});

import { fakeAnchor, serve, startTestDb, type FakeAnchor, type TestDb } from './_harness.js';

const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const OTHER_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const SECRET = { 'x-service-secret': 'test-secret-value' };

let tdb: TestDb;
let srv: Awaited<ReturnType<typeof serve>>;
let cheap: FakeAnchor;     // 0% fee, rate 90
let pricey: FakeAnchor;    // 2% fee,  rate 91 (better rate, worse fee)
let pool: import('pg').Pool;

const j = (r: Response) => r.json() as Promise<any>;
const register = (body: Record<string, unknown>) =>
  fetch(`${srv.url}/anchors`, { method: 'POST', headers: { 'content-type': 'application/json', ...SECRET }, body: JSON.stringify(body) });

beforeAll(async () => {
  tdb = await startTestDb();
  const { createApp } = await import('../app.js');
  pool = (await import('../db.js')).pool as any;
  srv = await serve(createApp());
  cheap = await fakeAnchor({ rate: '90.00' });
  pricey = await fakeAnchor({ rate: '91.00' });

  const base = { regions: ['India'], status: 'active', limits: { min_amount: 1, max_amount: 100000 } };
  for (const [id, fa, fee] of [['cheap', cheap, { fixed: 0, percent: 0 }], ['pricey', pricey, { fixed: 0, percent: 0.02 }]] as const) {
    const r = await register({
      ...base, id, name: `Anchor ${id}`, domain: `localhost:${fa.port}`, api_url: `http://127.0.0.1:${fa.port}`,
      capabilities: { supportedAssets: ['USDC'], supportedRails: ['UPI'], settlementModel: 'instant', assetIssuer: ISSUER },
      fee_config: fee, network: 'testnet',
    });
    expect(r.status, await r.clone().text()).toBe(200);
  }
  // A just-registered anchor has treasury_capacity=0 until the first health poll (existing
  // behaviour; the worker polls every 15s in production), so run it before routing.
  const { checkAnchorHealth } = await import('../health.js');
  await checkAnchorHealth('cheap', `http://127.0.0.1:${cheap.port}`);
  await checkAnchorHealth('pricey', `http://127.0.0.1:${pricey.port}`);
});

/** Make an ad-hoc anchor routable (what the first health poll does in production). */
const makeRoutable = (id: string) => pool.query(`UPDATE aggregator.anchors SET treasury_capacity = 1000000 WHERE id = $1`, [id]);
afterAll(async () => { await srv?.close(); await cheap?.close(); await pricey?.close(); await tdb?.stop(); });

describe('legacy API — response shapes unchanged (regression)', () => {
  it('GET /anchors', async () => {
    const body = await j(await fetch(`${srv.url}/anchors`));
    expect(Object.keys(body)).toEqual(['anchors']);
    expect(Object.keys(body.anchors[0]).sort()).toEqual(
      ['capabilities', 'current_availability', 'domain', 'id', 'limits', 'name', 'regions', 'status']);
  });
  it('POST /quote → camelCase Quote with numeric fields', async () => {
    const q = await j(await fetch(`${srv.url}/quote`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 1000, currency: 'INR', asset: 'USDC', rail: 'UPI' }) }));
    expect(Object.keys(q).sort()).toEqual(['anchorId', 'destAsset', 'estimatedFees', 'expiresAt', 'fiatAmount', 'fiatCurrency', 'fxRate', 'id', 'paymentRail', 'reasoning', 'settlementEstMins']);
    expect(typeof q.fiatAmount).toBe('number');
    expect([90, 91]).toContain(q.fxRate); // now the CHOSEN ANCHOR's own rate: there is no static default any more
    const got = await j(await fetch(`${srv.url}/quote/${q.id}`));
    expect(got.expires_at).toBeTruthy();           // legacy GET stays snake_case
    expect(got.anchor_id).toBe(q.anchorId);
  });
  it('POST /route → legacy RouteResult without the new internal fee fields', async () => {
    const r = await j(await fetch(`${srv.url}/route`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 1000, currency: 'INR', asset: 'USDC', rail: 'UPI' }) }));
    expect(Object.keys(r).sort()).toEqual(['anchorId', 'apiUrl', 'breakdown', 'fees', 'name', 'reasoning', 'score', 'settlementMins']);
  });
  it('GET /capabilities and /health', async () => {
    expect(await j(await fetch(`${srv.url}/capabilities`))).toEqual({ supportedAssets: ['USDC'], supportedRails: ['UPI'], supportedBanks: [] });
    const h = await j(await fetch(`${srv.url}/health`));
    expect(h).toMatchObject({ status: 'up', database: 'connected', anchors: { total: 2 } });
  });
  it('POST /quote still validates required params with the legacy message', async () => {
    const r = await fetch(`${srv.url}/quote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(400);
    expect((await j(r)).error).toMatch(/Missing required parameters/);
  });
  it('POST /transactions/start hands off the anchor\'s REAL toml endpoints; quote expiry still enforced', async () => {
    const q = await j(await fetch(`${srv.url}/quote`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 1000, currency: 'INR', asset: 'USDC', rail: 'UPI' }) }));
    const start = await j(await fetch(`${srv.url}/transactions/start`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId: q.id, account: ISSUER }) }));
    expect(start.success).toBe(true);
    expect(start.handoff.webAuthEndpoint).toMatch(/\/auth$/);
    expect(start.handoff.transferServer).toMatch(/\/sep24$/);
    await pool.query(`UPDATE aggregator.quotes SET expires_at = now() - interval '1 minute' WHERE id = $1`, [q.id]);
    const expired = await fetch(`${srv.url}/transactions/start`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId: q.id, account: ISSUER }) });
    expect(expired.status).toBe(410);
  });
  it('refuses to hand off an anchor whose stellar.toml is on ANOTHER network', async () => {
    const mainnetAnchor = await fakeAnchor({ passphrase: 'Public Global Stellar Network ; September 2015' });
    try {
      expect((await register({ id: 'wrongnet', name: 'W', domain: `localhost:${mainnetAnchor.port}`, api_url: `http://127.0.0.1:${mainnetAnchor.port}`,
        capabilities: { supportedAssets: ['EURX'], supportedRails: ['UPI'] }, network: 'testnet' })).status).toBe(200);
      await makeRoutable('wrongnet');
      const q = await j(await fetch(`${srv.url}/quote`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 1000, currency: 'INR', asset: 'EURX', rail: 'UPI' }) }));
      const r = await fetch(`${srv.url}/transactions/start`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ quoteId: q.id, account: ISSUER }) });
      expect(r.status).toBe(409);
    } finally { await mainnetAnchor.close(); await pool.query(`DELETE FROM aggregator.routing_decisions WHERE preferred_anchor_id='wrongnet'`); await pool.query(`DELETE FROM aggregator.quotes WHERE anchor_id='wrongnet'`); await pool.query(`DELETE FROM aggregator.anchors WHERE id='wrongnet'`); }
  });
  it('re-registering updates in place (idempotent upsert, as platform-api relies on)', async () => {
    const r = await register({ id: 'cheap', name: 'Anchor cheap v2', domain: `localhost:${cheap.port}`, api_url: `http://127.0.0.1:${cheap.port}`,
      capabilities: { supportedAssets: ['USDC'], supportedRails: ['UPI'], settlementModel: 'instant', assetIssuer: ISSUER }, fee_config: { fixed: 0, percent: 0 },
      limits: { min_amount: 1, max_amount: 100000 } });
    expect((await j(r)).anchor.name).toBe('Anchor cheap v2');
  });
});

describe('/v1 — public API', () => {
  it('GET /v1/anchors: normalized, network-scoped, no internal URLs', async () => {
    const body = await j(await fetch(`${srv.url}/v1/anchors?asset=USDC&rail=UPI`, { headers: { origin: 'https://app.example' } }));
    expect(body.network).toBe('testnet');
    expect(body.anchors).toHaveLength(2);
    const a = body.anchors.find((x: any) => x.id === 'cheap');
    expect(a).toMatchObject({ homeDomain: `localhost:${cheap.port}`, network: 'testnet', available: true, assets: [{ code: 'USDC', issuer: ISSUER }], rails: ['UPI'] });
    expect(a.stellarTomlUrl).toBe(`http://localhost:${cheap.port}/.well-known/stellar.toml`);
    expect(JSON.stringify(body)).not.toMatch(/api_url|business-server|127\.0\.0\.1/);
  });
  it('sets CORS headers and answers preflight', async () => {
    const r = await fetch(`${srv.url}/v1/anchors`, { headers: { origin: 'https://app.example' } });
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect((await fetch(`${srv.url}/v1/quotes`, { method: 'OPTIONS', headers: { origin: 'https://app.example' } })).status).toBe(204);
  });
  it('anchors on another network are invisible and unroutable', async () => {
    await pool.query(`INSERT INTO aggregator.anchors (id,name,domain,api_url,capabilities,network)
      VALUES ('mainnet-anchor','M','m.example.com','https://m.example.com','{"supportedAssets":["USDC"],"supportedRails":["UPI"]}','mainnet')`);
    await makeRoutable('mainnet-anchor');
    const ids = (await j(await fetch(`${srv.url}/v1/anchors`))).anchors.map((a: any) => a.id);
    expect(ids).not.toContain('mainnet-anchor');
    expect((await fetch(`${srv.url}/v1/anchors/mainnet-anchor`)).status).toBe(404);
    const q = await j(await fetch(`${srv.url}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ side: 'buy', amount: '1000', fiat: 'INR', asset: { code: 'USDC' }, rail: 'UPI' }) }));
    expect(q.quotes.map((x: any) => x.anchorId)).not.toContain('mainnet-anchor');
  });

  it('POST /v1/quotes (buy): ranked, decimal strings, per-anchor live rate, binding:false', async () => {
    const r = await fetch(`${srv.url}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ side: 'buy', amount: '1000', fiat: 'INR', asset: { code: 'USDC', issuer: ISSUER }, rail: 'UPI' }) });
    const body = await j(r);
    const { quotes } = body;
    expect(body.network).toBe('testnet'); // every /v1 response states its network so SDKs can verify consistency
    expect(quotes).toHaveLength(2);
    // cheap: 1000/90 = 11.1111111 (0 fee). pricey: 1000/91 = 10.9890109 gross, fee 0.2197803 → 10.7692306. Cheap wins.
    expect(quotes[0]).toMatchObject({ anchorId: 'cheap', rank: 1, binding: false, side: 'buy',
      pay: { asset: { kind: 'fiat', code: 'INR' }, amount: '1000.00' },
      receive: { asset: { kind: 'stellar', code: 'USDC', issuer: ISSUER }, amount: '11.1111111' },
      rate: { inrPerUnit: '90', source: 'anchor:test-rate' } });
    expect(quotes[1]).toMatchObject({ anchorId: 'pricey', rank: 2, receive: { amount: '10.7692306' }, fee: { amount: '0.2197803' } });
    expect(typeof quotes[0].receive.amount).toBe('string');
    // round-trip by id (also proves persistence of the asset leg)
    const got = await j(await fetch(`${srv.url}/v1/quotes/${quotes[0].id}`));
    expect(got).toMatchObject({ network: 'testnet', id: quotes[0].id, receive: { amount: '11.1111111' }, expired: false, binding: false, anchorName: 'Anchor cheap v2' });
  });
  it('POST /v1/quotes (sell): asset in, INR out, floored to paise', async () => {
    const { quotes } = await j(await fetch(`${srv.url}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ side: 'sell', amount: '10', fiat: 'INR', asset: { code: 'USDC' }, rail: 'UPI' }) }));
    // cheap: 10×90 = 900.00 ; pricey: (10-0.2)×91 = 891.80
    expect(quotes[0]).toMatchObject({ anchorId: 'cheap', side: 'sell', pay: { amount: '10.0000000' }, receive: { amount: '900.00', asset: { kind: 'fiat', code: 'INR' } } });
    expect(quotes[1].receive.amount).toBe('891.80');
  });
  it('issuer-qualified: a different issuer matches NO anchor (ticker alone is not identity)', async () => {
    const r = await fetch(`${srv.url}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ side: 'buy', amount: '1000', fiat: 'INR', asset: { code: 'USDC', issuer: OTHER_ISSUER }, rail: 'UPI' }) });
    expect(r.status).toBe(404);
    expect((await j(r)).error.code).toBe('no_eligible_anchor');
  });
  const quoteReq = (asset: string) => fetch(`${srv.url}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ side: 'buy', amount: '885', fiat: 'INR', asset: { code: asset }, rail: 'UPI' }) });
  const registerAs = async (id: string, fa: { port: number }, asset: string) => {
    await register({ id, name: id, domain: `localhost:${fa.port}`, api_url: `http://127.0.0.1:${fa.port}`,
      capabilities: { supportedAssets: [asset], supportedRails: ['UPI'], settlementModel: 'instant' }, fee_config: {} });
    await makeRoutable(id);
  };
  it('NO fallback rate: when every eligible anchor is unreachable the answer is an explicit 503 rate_unavailable (never a made-up quote)', async () => {
    const dead = await fakeAnchor(); const port = dead.port; await dead.close();
    await registerAs('dead', { port }, 'DEADX');
    const r = await quoteReq('DEADX');
    expect(r.status).toBe(503);
    const body = await j(r);
    expect(body.error.code).toBe('rate_unavailable');
    expect(body.error.details).toEqual([{ anchorId: 'dead', anchorName: 'dead', reason: 'rate_unavailable' }]);
  });
  it('an anchor that cannot price (down / garbage / zero) is excluded AND reported; others still quote', async () => {
    const live = await fakeAnchor({ rate: '80.00' });
    const down = await fakeAnchor({ quote: 'down' }), garbage = await fakeAnchor({ quote: 'garbage' }), zero = await fakeAnchor({ quote: 'zero' });
    await registerAs('mixlive', live, 'MIXX'); await registerAs('mixdown', down, 'MIXX'); await registerAs('mixgarbage', garbage, 'MIXX'); await registerAs('mixzero', zero, 'MIXX');
    const body = await j(await quoteReq('MIXX'));
    expect(body.quotes.map((q: any) => q.anchorId)).toEqual(['mixlive']);
    expect(body.quotes[0].rate).toEqual({ inrPerUnit: '80', source: 'anchor:test-rate' });
    expect(body.unavailable.map((u: any) => u.anchorId).sort()).toEqual(['mixdown', 'mixgarbage', 'mixzero']);
    expect(body.unavailable.every((u: any) => u.reason === 'rate_unavailable')).toBe(true);
    for (const f of [live, down, garbage, zero]) await f.close();
  });
  const REF = { source: 'reflector', role: 'reference_only', referenceNetwork: 'mainnet', anchorNetwork: 'testnet', inrPerUsdc: '92.727511', asOf: '2026-12-11T10:00:00Z', ageSeconds: 90, inrUsd: 'x' };
  const GUARD = { status: 'warn', mode: 'advisory', blocked: false, deviationBps: 120, depegBps: 4, reasons: [{ code: 'deviation_warn', message: 'free text' }] };
  it('relays VALIDATED reference + guard on each quote (and on GET by id) without ever pricing from them', async () => {
    const a = await fakeAnchor({ rate: '70.00', meta: { reference: REF, guard: GUARD } });
    await registerAs('metaok', a, 'METAX');
    const { quotes } = await j(await quoteReq('METAX'));
    expect(quotes[0].rate).toEqual({ inrPerUnit: '70', source: 'anchor:test-rate',
      reference: { source: 'reflector', role: 'reference_only', referenceNetwork: 'mainnet', anchorNetwork: 'testnet', inrPerUsdc: '92.727511', asOf: '2026-12-11T10:00:00.000Z', ageSeconds: 90 },
      guard: { status: 'warn', mode: 'advisory', blocked: false, deviationBps: 120, depegBps: 4, reasons: ['deviation_warn'] } });
    expect(quotes[0].receive.amount).toBe('12.6428571');                          // 885 / 70: priced from the ANCHOR's rate, not the 92.72 reference
    const got = await j(await fetch(`${srv.url}/v1/quotes/${quotes[0].id}`));
    expect(got.rate).toEqual(quotes[0].rate);                                    // persisted
    await a.close();
  });
  it('malformed advisory metadata is dropped, the quote is still served', async () => {
    const a = await fakeAnchor({ rate: '70.00', meta: { reference: { ...REF, role: 'executable' }, guard: { ...GUARD, status: 'great' } } });
    await registerAs('metabad', a, 'METAY');
    const { quotes } = await j(await quoteReq('METAY'));
    expect(quotes[0].rate).toEqual({ inrPerUnit: '70', source: 'anchor:test-rate' });
    await a.close();
  });
  it('an anchor whose guard is BLOCKING (enforce) is excluded and reported as price_check_pause; others still quote', async () => {
    const live = await fakeAnchor({ rate: '70.00' });
    const paused = await fakeAnchor({ rate: '60.00', meta: { guard: { status: 'block', mode: 'enforce', blocked: true, deviationBps: 900, depegBps: 1, reasons: [{ code: 'deviation_block', message: 'm' }] } } });
    await registerAs('pauselive', live, 'METAZ'); await registerAs('pausepaused', paused, 'METAZ');
    const body = await j(await quoteReq('METAZ'));
    expect(body.quotes.map((q: any) => q.anchorId)).toEqual(['pauselive']);
    expect(body.unavailable).toEqual([{ anchorId: 'pausepaused', anchorName: 'pausepaused', reason: 'price_check_pause' }]);
    await live.close(); await paused.close();
  });
  it('if EVERY eligible anchor is paused: 503 rate_unavailable with reason price_check_pause (advisory-mode blocks never exclude)', async () => {
    const paused = await fakeAnchor({ meta: { guard: { status: 'block', mode: 'enforce', blocked: true, deviationBps: 900, depegBps: 1, reasons: [] } } });
    const advisory = await fakeAnchor({ meta: { guard: { status: 'block', mode: 'advisory', blocked: false, deviationBps: 900, depegBps: 1, reasons: [] } } });
    await registerAs('allpaused', paused, 'METAP'); await registerAs('advonly', advisory, 'METAQ');
    const r = await quoteReq('METAP'); expect(r.status).toBe(503);
    expect((await j(r)).error.details).toEqual([{ anchorId: 'allpaused', anchorName: 'allpaused', reason: 'price_check_pause' }]);
    const ok = await j(await quoteReq('METAQ'));
    expect(ok.quotes).toHaveLength(1); expect(ok.quotes[0].rate.guard).toMatchObject({ status: 'block', blocked: false });
    await paused.close(); await advisory.close();
  });
  it('successful responses always carry `unavailable` (empty when everything priced)', async () => {
    const body = await j(await quoteReq('USDC'));
    expect(body.unavailable).toEqual([]);
  });
  it('regression: the aggregator source contains no hardcoded INR rate', async () => {
    const { readFileSync, readdirSync } = await import('node:fs'); const { fileURLToPath } = await import('node:url');
    const root = fileURLToPath(new URL('..', import.meta.url));
    const hits = readdirSync(root).filter((f) => f.endsWith('.ts')).filter((f) => /\b88\.5\b|aggregator-default|FX_RATE_INR_USDC/.test(readFileSync(`${root}/${f}`, 'utf8')));
    expect(hits).toEqual([]);
  });
  it.each([
    [{ side: 'hold', amount: '1', fiat: 'INR', asset: { code: 'USDC' }, rail: 'UPI' }],
    [{ side: 'buy', amount: 1000, fiat: 'INR', asset: { code: 'USDC' }, rail: 'UPI' }],       // number, not string
    [{ side: 'buy', amount: '-5', fiat: 'INR', asset: { code: 'USDC' }, rail: 'UPI' }],
    [{ side: 'buy', amount: '1e3', fiat: 'INR', asset: { code: 'USDC' }, rail: 'UPI' }],
    [{ side: 'buy', amount: '10.123', fiat: 'INR', asset: { code: 'USDC' }, rail: 'UPI' }],   // >2dp fiat
    [{ side: 'buy', amount: '10', fiat: 'inr', asset: { code: 'USDC' }, rail: 'UPI' }],
    [{ side: 'buy', amount: '10', fiat: 'INR', asset: { code: 'USDC', issuer: 'bad' }, rail: 'UPI' }],
    [{ side: 'buy', amount: '10', fiat: 'INR', asset: { code: 'US DC' }, rail: 'UPI' }],
  ])('400 invalid_request for bad input %#', async (body) => {
    const r = await fetch(`${srv.url}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(r.status).toBe(400);
    expect((await j(r)).error.code).toBe('invalid_request');
  });
  it('refuses fiat currencies the engine cannot price (INR-only; never mis-priced at an INR rate)', async () => {
    for (const fiat of ['USD', 'JPY']) {
      const r = await fetch(`${srv.url}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ side: 'buy', amount: '10', fiat, asset: { code: 'USDC' }, rail: 'UPI' }) });
      expect(r.status).toBe(400);
      expect((await j(r)).error.code).toBe('unsupported_currency');
    }
  });
  it('v1 never leaks internal error text', async () => {
    const r = await fetch(`${srv.url}/v1/quotes/not-a-uuid`);
    expect(r.status).toBe(404);
    expect(await j(r)).toEqual({ error: { code: 'quote_not_found', message: 'Quote not found' } });
  });
  it('legacy-created quotes are not served via /v1 (shape cannot be represented)', async () => {
    const q = await j(await fetch(`${srv.url}/quote`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 1000, currency: 'INR', asset: 'USDC', rail: 'UPI' }) }));
    expect((await fetch(`${srv.url}/v1/quotes/${q.id}`)).status).toBe(404);
  });
  it('registration is NOT reachable under /v1', async () => {
    expect((await fetch(`${srv.url}/v1/anchors`, { method: 'POST', headers: { 'content-type': 'application/json', ...SECRET }, body: '{}' })).status).toBe(404);
  });
});

describe('/v1 quote limits (enforced where known, explicit when unknown)', () => {
  const quote = (body: Record<string, unknown>) => fetch(`${srv.url}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fiat: 'INR', rail: 'UPI', ...body }) });
  const addAnchor = async (id: string, asset: string, fa: FakeAnchor, limits: Record<string, unknown>) => {
    expect((await register({ id, name: id, domain: `localhost:${fa.port}`, api_url: `http://127.0.0.1:${fa.port}`, limits,
      capabilities: { supportedAssets: [asset], supportedRails: ['UPI'] }, fee_config: {} })).status).toBe(200);
    await makeRoutable(id);
  };

  it('registry limits apply and are reported with source:"registry"', async () => {
    const { quotes } = await j(await quote({ side: 'buy', amount: '1000', asset: { code: 'USDC' } }));
    expect(quotes[0].limits).toEqual({ min: '1', max: '100000', source: 'registry' });
  });
  it('rejects amounts outside every eligible anchor\'s known limits (422, with details)', async () => {
    for (const amount of ['0.5', '200000']) {
      const r = await quote({ side: 'sell', amount, asset: { code: 'USDC' } });
      expect(r.status).toBe(422);
      const e = (await j(r)).error;
      expect(e.code).toBe('amount_out_of_limits');
      expect(e.details.map((d: any) => d.anchorId).sort()).toEqual(['cheap', 'pricey']);
    }
  });
  it('the anchor\'s LIVE limits override the registry\'s, and are enforced', async () => {
    const strict = await fakeAnchor({ limits: { min: 50, max: 500 } });
    try {
      await addAnchor('strict', 'LIMX', strict, { min_amount: 1, max_amount: 100000 }); // registry is looser than reality
      expect((await quote({ side: 'sell', amount: '10', asset: { code: 'LIMX' } })).status).toBe(422);   // < live min
      expect((await quote({ side: 'sell', amount: '600', asset: { code: 'LIMX' } })).status).toBe(422);  // > live max
      const { quotes } = await j(await quote({ side: 'sell', amount: '100', asset: { code: 'LIMX' } }));
      expect(quotes[0].limits).toEqual({ min: '50', max: '500', source: 'anchor' });
      const again = await j(await fetch(`${srv.url}/v1/quotes/${quotes[0].id}`));
      expect(again.limits).toEqual({ min: '50', max: '500', source: 'anchor' }); // persisted
    } finally { await strict.close(); }
  });
  it('limits unknown → quoted, but explicitly flagged unknown (NOT silently unlimited)', async () => {
    const open = await fakeAnchor();
    try {
      await addAnchor('nolimits', 'NOLIM', open, {});
      const { quotes } = await j(await quote({ side: 'sell', amount: '123456', asset: { code: 'NOLIM' } }));
      expect(quotes[0].limits).toEqual({ min: null, max: null, source: 'unknown' });
    } finally { await open.close(); }
  });
  it('a limits-excluded anchor is skipped while others still quote (partial eligibility)', async () => {
    // USDC: cheap/pricey both allow 1..100000 via registry; tighten ONLY pricey's live limits.
    const tight = await fakeAnchor({ rate: '91.00', limits: { min: 1000, max: 2000 } });
    const old = pricey;
    try {
      await pool.query(`UPDATE aggregator.anchors SET api_url = $1 WHERE id = 'pricey'`, [`http://127.0.0.1:${tight.port}`]);
      const { quotes } = await j(await quote({ side: 'sell', amount: '10', asset: { code: 'USDC' } }));
      expect(quotes.map((q: any) => q.anchorId)).toEqual(['cheap']);
    } finally { await pool.query(`UPDATE aggregator.anchors SET api_url = $1 WHERE id = 'pricey'`, [`http://127.0.0.1:${old.port}`]); await tight.close(); }
  });
});

describe('registry-doctor — real SQL wiring', () => {
  it('lists rows, renames a stale domain, and writes an audit entry', async () => {
    const { realDeps, diagnose } = await import('../../scripts/registry-doctor.js');
    await pool.query(`INSERT INTO aggregator.anchors (id,name,domain,api_url,capabilities) VALUES ('stale1','S','sep.stale1.example.com','http://business-server-stale1:3000','{}')`);
    const real = await realDeps();
    // Real DB + real rename; the toml lookups are faked (no DNS in tests): stale host dead, bare host alive on testnet.
    const deps = { ...real, fetchToml: async (d: string) => (d === 'stale1.example.com' ? 'NETWORK_PASSPHRASE="Test SDF Network ; September 2015"\n' : null) };
    const f = (await diagnose(deps, { apply: true })).find((x) => x.id === 'stale1')!;
    expect(f).toMatchObject({ domainAction: 'rename', networkStatus: 'ok' });
    expect((await pool.query(`SELECT domain FROM aggregator.anchors WHERE id='stale1'`)).rows[0].domain).toBe('stale1.example.com');
    expect((await pool.query(`SELECT 1 FROM aggregator.audit_logs WHERE event_type='registry.domain_fixed' AND description LIKE 'stale1:%'`)).rowCount).toBe(1);
    await pool.query(`DELETE FROM aggregator.anchors WHERE id='stale1'`);
  });
});

describe('health worker (SSRF-guarded fetch still reaches a legit anchor)', () => {
  it('marks an anchor available from its /health', async () => {
    await pool.query(`UPDATE aggregator.anchors SET current_availability=false WHERE id='cheap'`);
    const { checkAnchorHealth } = await import('../health.js');
    await checkAnchorHealth('cheap', `http://127.0.0.1:${cheap.port}`);
    const { rows } = await pool.query(`SELECT current_availability FROM aggregator.anchors WHERE id='cheap'`);
    expect(rows[0].current_availability).toBe(true);
  });
});
