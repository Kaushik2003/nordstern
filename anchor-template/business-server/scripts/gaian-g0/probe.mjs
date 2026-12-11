#!/usr/bin/env node
// G0 sandbox verification for Gaian API v2. SERVER-SIDE ONLY, credentials from the environment, NEVER committed or printed.
//
//   GAIAN_API_KEY=...  GAIAN_API_SECRET=...  [GAIAN_BASE_URL=https://sandbox.gaian.network]  [GAIAN_TEST_WALLET=G... classic account]
//   node scripts/gaian-g0/probe.mjs --stage 1            # auth + indicative rates + QR parse (no user, nothing created)
//   node scripts/gaian-g0/probe.mjs --stage 2            # create a sandbox user + wallet, get the hosted KYC link, read market access
//   node scripts/gaian-g0/probe.mjs --stage 3 --user usr_.. --qr "<qr>" --amount N [--country VN]   # quote (needs APPROVED KYC for the corridor)
//   node scripts/gaian-g0/probe.mjs --stage 4 --quote qt_.. [--user usr_..]   # place an order, DECODE the unsigned XDR, identify the network. Moves NO money.
//   node scripts/gaian-g0/probe.mjs --stage 5 --order ord_.. --user usr_..    # status + list; idempotency probe is --stage 4 --dup
//
// SAFETY: this script contains NO code that signs or submits a Stellar transaction, so it cannot move money. It refuses the production
// host unless --allow-production is given AND never runs stages 3-5 against production. Findings (no secrets) go to gaian-g0-findings.json (gitignored).
import fs from 'node:fs'; 
import { makeClient } from './hmac.mjs';
import { analyseXdr } from './xdr.mjs';

// Optional: load the repo-root .env (git-ignored) without printing anything. Real environment variables win.
try {
  const envFile = new URL('../../../../.env', import.meta.url);
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2'); }
} catch { /* no .env: rely on the environment */ }
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : (process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? true : process.argv[i + 1]); };
const stage = Number(arg('stage', 0));
const baseUrl = (process.env.GAIAN_BASE_URL || 'https://sandbox.gaian.network').replace(/\/$/, '');
// Separate pairs per environment: GAIAN_SANDBOX_* is used for the sandbox host, GAIAN_API_KEY/GAIAN_SECRET_KEY (production) otherwise.
const isSandboxHost = /sandbox\.gaian\.network/i.test(baseUrl);
const apiKey = (isSandboxHost && process.env.GAIAN_SANDBOX_API_KEY) || process.env.GAIAN_API_KEY;
const secret = (isSandboxHost && process.env.GAIAN_SANDBOX_SECRET_KEY) || process.env.GAIAN_API_SECRET || process.env.GAIAN_SECRET_KEY;
const VIETQR_SAMPLE = '00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B';   // from Gaian's docs
if (!apiKey || !secret) { console.error('Set GAIAN_API_KEY and GAIAN_API_SECRET in the environment (never in the repo).'); process.exit(2); }
const production = /^https:\/\/api\.gaian\.network/i.test(baseUrl);
if (production && !arg('allow-production')) { console.error('Refusing the PRODUCTION host. This script is for the sandbox.'); process.exit(2); }
if (production && stage >= 3) { console.error('Stages 3-5 never run against production.'); process.exit(2); }
const { call, redact } = makeClient({ baseUrl, apiKey, secret });

const FILE = new URL('./gaian-g0-findings.json', import.meta.url);
const findings = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
findings.baseUrl = baseUrl; findings.updatedAt = new Date().toISOString();
const note = (k, v) => { findings[k] = v; console.log(`\n== ${k}\n${redact(typeof v === 'string' ? v : JSON.stringify(v, null, 1)).slice(0, 2500)}`); };
const brief = (r) => ({ status: r.status, ms: r.ms, ...(r.rateLimit && Object.keys(r.rateLimit).length ? { rateLimit: r.rateLimit } : {}), body: r.json ?? r.text ?? r.error });
const save = () => fs.writeFileSync(FILE, JSON.stringify(findings, null, 2));

async function stage1() {
  note('s1.exchangeRate', brief(await call('GET', '/api/v2/exchange-rate', { query: 'country=VN' })));
  // Auth behaviour probes (all read-only GETs): tampered signature, stale/future timestamps, exact replay.
  const now = Math.floor(Date.now() / 1000);
  const bad = await call('GET', '/api/v2/exchange-rate', { query: 'country=VN', signWith: secret + 'x' });
  const skew = {};
  for (const d of [-60, -300, -900, 300, 900]) skew[`${d}s`] = (await call('GET', '/api/v2/exchange-rate', { query: 'country=VN', timestamp: now + d })).status;
  const ts = now; const r1 = await call('GET', '/api/v2/exchange-rate', { query: 'country=VN', timestamp: ts }), r2 = await call('GET', '/api/v2/exchange-rate', { query: 'country=VN', timestamp: ts });
  note('s1.authProbes', { tamperedSignatureStatus: bad.status, timestampSkewStatus: skew, exactReplayStatuses: [r1.status, r2.status] });
  note('s1.parseQrVN', brief(await call('POST', '/api/v2/parseQr', { body: { qrString: VIETQR_SAMPLE, country: 'VN' } })));
}

async function stage2() {
  const wallet = process.env.GAIAN_TEST_WALLET;
  const u = await call('POST', '/api/v2/users'); note('s2.createUser', brief(u)); const userId = u.json?.data?.userId; if (!userId) return;
  if (wallet) note('s2.createWallet', brief(await call('POST', `/api/v2/users/${userId}/wallets`, { body: { address: wallet, chain: 'stellar' } })));
  note('s2.kycUrl', brief(await call('POST', `/api/v2/users/${userId}/kyc-url`, { body: {} })));
  note('s2.markets', brief(await call('GET', `/api/v2/users/${userId}/markets`)));
  note('s2.limits', brief(await call('GET', '/api/v2/limits/user', { query: `userId=${userId}&country=VN` })));
  console.log(`\nuserId=${userId}  -> open the KYC link above in a browser, finish the sandbox KYC, then re-run --stage 2 reads or --stage 3.`);
}

async function stage3() {
  const userId = arg('user'), qr = arg('qr', VIETQR_SAMPLE), amount = Number(arg('amount', 0));
  if (!userId || !amount) throw new Error('--user and --amount are required');
  const body = { qrString: qr, amount, chainId: 148, settlementCurrency: arg('currency', 'VND'), userId, ...(arg('country') ? { country: arg('country') } : {}), ...(process.env.GAIAN_TEST_WALLET ? { fromAddress: process.env.GAIAN_TEST_WALLET } : {}) };
  const q = await call('POST', '/api/v2/quote', { body }); note('s3.quote', brief(q));
  if (q.json?.data?.quoteId) findings.lastQuote = { quoteId: q.json.data.quoteId, expiresAt: q.json.data.expiresAt, settlementAmount: q.json.data.settlementAmount, settlementCurrency: q.json.data.settlementCurrency };
}

async function stage4() {
  const quoteId = arg('quote', findings.lastQuote?.quoteId); if (!quoteId) throw new Error('--quote is required (or run stage 3 first)');
  const o = await call('POST', '/api/v2/orders', { body: { quoteId, sourceAsset: 'USDC' } }); note('s4.placeOrder', brief(o));
  const d = o.json?.data;
  if (d?.encodedTransaction) {
    findings.lastOrder = { orderId: d.orderId, expiresAt: d.expiresAt, depositAddress: d.depositAddress, memo: d.memo, settlementAmount: d.settlementAmount, quotedAt: new Date().toISOString() };
    note('s4.xdrAnalysis', analyseXdr(d.encodedTransaction, d));
    if (d.expiresAt) note('s4.orderLifetimeSeconds', Math.round((Date.parse(d.expiresAt) - Date.now()) / 1000));
  }
  if (arg('dup')) {                                              // idempotency probe: the SAME quote again (a consumed quote must 409). Creates nothing if it 409s.
    note('s4.duplicatePlaceOrder', brief(await call('POST', '/api/v2/orders', { body: { quoteId, sourceAsset: 'USDC' } })));
  }
}

async function stage5() {
  const orderId = arg('order', findings.lastOrder?.orderId), userId = arg('user'); if (!orderId) throw new Error('--order is required');
  note('s5.orderStatus', brief(await call('GET', `/api/v2/orders/${orderId}`)));
  if (userId) { note('s5.listOrders', brief(await call('GET', `/api/v2/users/${userId}/orders`, { query: 'page=1&page_size=5' }))); }
  // verify with a hash that cannot exist: documents the "pending / not found" behaviour. SAFE: nothing was paid.
  if (arg('verify-nonexistent')) note('s5.verifyNonexistentHash', brief(await call('POST', `/api/v2/orders/${orderId}/verify`, { body: { transactionHash: '0'.repeat(64) } })));
}

try { await ({ 1: stage1, 2: stage2, 3: stage3, 4: stage4, 5: stage5 }[stage] ?? (() => { throw new Error('use --stage 1..5 (see header)'); }))(); }
catch (e) { console.error('ERROR:', redact(String(e?.message ?? e))); process.exitCode = 1; }
finally { save(); }
