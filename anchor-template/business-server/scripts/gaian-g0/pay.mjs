#!/usr/bin/env node
// G0 payment verification spike. TESTNET ONLY (see testnet.mjs: hard-wired passphrase/Horizon/issuer + a pre-submit guard). Uses the throwaway
// payer from setup.mjs and Gaian's SANDBOX. Every submission prints NETWORK / ISSUER / DEST / AMOUNT first and is refused unless it is a single
// testnet-USDC payment of <= 5 USDC to the order's deposit address.
//   node scripts/gaian-g0/pay.mjs happy | memo | under | late | dupverify | recovery | webhooks
import fs from 'node:fs'; import http from 'node:http'; import crypto from 'node:crypto'; import { spawn } from 'node:child_process';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { makeClient } from './hmac.mjs'; import { analyseXdr } from './xdr.mjs';
import { PASSPHRASE, loadState, submitTestnet, buildPayment, server, USDC } from './testnet.mjs';

const envp = new URL('../../../../.env', import.meta.url); const env = {};
for (const l of fs.readFileSync(envp, 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0) env[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
const BASE = 'https://sandbox.gaian.network';
if (!/sandbox\.gaian\.network/.test(BASE)) throw new Error('sandbox only');
const { call, redact } = makeClient({ baseUrl: BASE, apiKey: env.GAIAN_SANDBOX_API_KEY, secret: env.GAIAN_SANDBOX_SECRET_KEY });
const st = loadState(); if (!st.secret || !st.userId) { console.error('run setup.mjs first'); process.exit(2); }
const kp = Keypair.fromSecret(st.secret);
const QR = '00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const T0 = Date.now(); const at = () => `+${((Date.now() - T0) / 1000).toFixed(0)}s`;
const MIN_REMAINING_SEC = 45;                                       // implementation rule: refuse an order without enough time left to sign + submit
const out = []; const rec = (k, v) => { out.push([k, v]); console.log(`   ${at()} ${k}:`, redact(typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 600)); };

async function freshOrder(amount = 50000) {
  const q = await call('POST', '/api/v2/quote', { body: { qrString: QR, amount, chainId: 148, settlementCurrency: 'USDC', country: 'VN', fromAddress: st.wallet, userId: st.userId } });
  if (q.status !== 200) throw new Error('quote failed ' + JSON.stringify(q.json?.error));
  const o = await call('POST', '/api/v2/orders', { body: { quoteId: q.json.data.quoteId, sourceAsset: 'USDC' } });
  if (o.status !== 200) throw new Error('order failed ' + o.status + ' ' + JSON.stringify(o.json?.error));
  const order = o.json.data, quote = q.json.data;
  const analysis = analyseXdr(order.encodedTransaction, order);
  const remaining = (Date.parse(order.expiresAt) - Date.now()) / 1000;
  const ok = analysis.networkFromIssuer.every((n) => n === 'testnet') && Object.entries(analysis.checks).filter(([k]) => k !== 'maxTimeVsExpiresAt').every(([, v]) => v === true);
  rec('order', { orderId: order.orderId, remainingSec: Math.round(remaining), quoteExpires: quote.expiresAt, orderExpires: order.expiresAt, settlement: order.settlementAmount, xdrChecksPass: ok });
  if (!ok) throw new Error('XDR checks failed: ' + JSON.stringify(analysis.checks));
  if (remaining < MIN_REMAINING_SEC) throw new Error(`only ${remaining.toFixed(0)}s left: refusing`);
  return { quote, order, tx: TransactionBuilder.fromXDR(order.encodedTransaction, PASSPHRASE) };
}
const expectFor = (order) => ({ source: kp.publicKey(), destination: order.depositAddress });
async function verify(orderId, hash, { until = true, maxSec = 60 } = {}) {
  let last; const t0 = Date.now();
  do { last = await call('POST', `/api/v2/orders/${orderId}/verify`, { body: { transactionHash: hash } }); rec('verify', { http: last.status, ...(last.json?.data ?? last.json?.error ?? {}) }); if (!until || last.json?.data?.status !== 0) break; await sleep(3000); } while (Date.now() - t0 < maxSec * 1000);
  return last;
}
async function watch(orderId, maxSec = 240) {
  let prev = null; const t0 = Date.now(); const trail = [];
  while (Date.now() - t0 < maxSec * 1000) {
    const r = await call('GET', `/api/v2/orders/${orderId}`); const s = r.json?.data; const k = `${s?.status}:${s?.statusLabel}`;
    if (k !== prev) { prev = k; trail.push({ at: at(), status: k }); rec('order status', k); }
    if ([10, 20, 21, 22].includes(s?.status)) break; await sleep(4000);
  }
  return trail;
}
const balance = async () => Number((await server.loadAccount(kp.publicKey())).balances.find((b) => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)?.balance ?? 0);

const scenarios = {
  async happy() {
    const { order, tx } = await freshOrder(); const b0 = await balance();
    const r = await submitTestnet(tx, kp, expectFor(order), 'happy'); rec('submitted', { hash: r.hash, ledger: r.ledger });
    await verify(order.orderId, r.hash); const trail = await watch(order.orderId);
    rec('payer USDC delta', +(await balance() - b0).toFixed(7)); rec('trail', trail);
    const full = await call('GET', `/api/v2/orders/${order.orderId}`); rec('final order', full.json?.data);
    const lst = await call('GET', `/api/v2/users/${st.userId}/orders`, { query: 'page=1&page_size=3' }); rec('list item', lst.json?.data?.[0]);
    st.happy = { orderId: order.orderId, hash: r.hash }; fs.writeFileSync(new URL('./gaian-g0-state.json', import.meta.url), JSON.stringify(st, null, 2), { mode: 0o600 });
  },
  async memo() {
    const { order } = await freshOrder(); const tx = await buildPayment({ kp, destination: order.depositAddress, amount: order.settlementAmount, memo: 'WRONGMEMO001', timebounds: true });
    const r = await submitTestnet(tx, kp, expectFor(order), 'wrong-memo'); rec('submitted', { hash: r.hash });
    await verify(order.orderId, r.hash); rec('trail', await watch(order.orderId, 150));
  },
  async under() {
    const { order } = await freshOrder(); const short = (Number(order.settlementAmount) * 0.9).toFixed(7);
    const tx = await buildPayment({ kp, destination: order.depositAddress, amount: short, memo: order.memo, timebounds: true });
    const r = await submitTestnet(tx, kp, expectFor(order), 'underpay'); rec('submitted', { hash: r.hash, sent: short, owed: order.settlementAmount });
    await verify(order.orderId, r.hash); rec('trail', await watch(order.orderId, 150));
  },
  async late() {
    const { order } = await freshOrder(); const wait = Date.parse(order.expiresAt) - Date.now() + 3000;
    console.log(`   waiting ${(wait / 1000).toFixed(0)}s for the order to expire…`); await sleep(wait);
    rec('order status after expiry', (await call('GET', `/api/v2/orders/${order.orderId}`)).json?.data?.statusLabel);
    const tx = await buildPayment({ kp, destination: order.depositAddress, amount: order.settlementAmount, memo: order.memo, timebounds: true });   // correct memo/amount, but AFTER expiry
    const r = await submitTestnet(tx, kp, expectFor(order), 'late(correct memo+amount after expiry)'); rec('submitted', { hash: r.hash });
    await verify(order.orderId, r.hash); rec('trail', await watch(order.orderId, 150));
  },
  async dupverify() {
    const h = st.happy; if (!h) throw new Error('run happy first');
    const before = (await call('GET', `/api/v2/orders/${h.orderId}`)).json?.data?.statusLabel; rec('status before', before);
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => call('POST', `/api/v2/orders/${h.orderId}/verify`, { body: { transactionHash: h.hash } })));
    rec('5 concurrent re-verifies', rs.map((r) => ({ http: r.status, status: r.json?.data?.status, label: r.json?.data?.statusLabel, reason: r.json?.data?.reasonCode })));
    const other = await freshOrder(); const wrong = await verify(other.order.orderId, h.hash, { until: false }); rec('verify OTHER order with the first order\'s hash', wrong.json?.data ?? wrong.json?.error);
    rec('status after', (await call('GET', `/api/v2/orders/${h.orderId}`)).json?.data?.statusLabel);
  },
  async recovery() {
    // Uncertain-creation recovery: re-placing a consumed quote 409s; can we find the order deterministically? (order.expiresAt == quote.expiresAt, user-scoped)
    const q = await call('POST', '/api/v2/quote', { body: { qrString: QR, amount: 50000, chainId: 148, settlementCurrency: 'USDC', country: 'VN', fromAddress: st.wallet, userId: st.userId } });
    const quote = q.json.data; const o1 = await call('POST', '/api/v2/orders', { body: { quoteId: quote.quoteId, sourceAsset: 'USDC' } });
    rec('first place (pretend the response was lost)', { http: o1.status });
    const o2 = await call('POST', '/api/v2/orders', { body: { quoteId: quote.quoteId, sourceAsset: 'USDC' } }); rec('second place, same quote', { http: o2.status, err: o2.json?.error });
    const l = await call('GET', `/api/v2/users/${st.userId}/orders`, { query: 'page=1&page_size=20' });
    const sec = (iso) => Math.floor(Date.parse(iso) / 1000);
    const matches = (l.json?.data ?? []).filter((x) => sec(x.expiresAt) === sec(quote.expiresAt));
    rec('list matches by (user, expiresAt==quote.expiresAt)', { matches: matches.length, orderId: matches[0]?.orderId, same: matches[0]?.orderId === o1.json?.data?.orderId });
    rec('list item keys', Object.keys(l.json?.data?.[0] ?? {}));
    // Two DIFFERENT quotes for the same amount back to back: are the lists separable by expiresAt?
    const qa = (await call('POST', '/api/v2/quote', { body: { qrString: QR, amount: 50000, chainId: 148, settlementCurrency: 'USDC', country: 'VN', fromAddress: st.wallet, userId: st.userId } })).json.data;
    await sleep(1200);
    const qb = (await call('POST', '/api/v2/quote', { body: { qrString: QR, amount: 50000, chainId: 148, settlementCurrency: 'USDC', country: 'VN', fromAddress: st.wallet, userId: st.userId } })).json.data;
    rec('two same-amount quotes: expiry seconds differ', { a: qa.expiresAt, b: qb.expiresAt, distinct: sec(qa.expiresAt) !== sec(qb.expiresAt) });
    // 6) place on a quote whose expiry has passed
    await sleep(Math.max(0, Date.parse(qa.expiresAt) - Date.now() + 2000)); const late = await call('POST', '/api/v2/orders', { body: { quoteId: qa.quoteId, sourceAsset: 'USDC' } }); rec('place order on an EXPIRED quote', { http: late.status, err: late.json?.error });
  },
};

const name = process.argv[2];
if (name === 'webhooks') { (await import('./webhooks.mjs')).run({ call, redact, freshOrder, submitTestnet, expectFor, verify, watch, kp, rec, sleep }); }
else {
  if (!scenarios[name]) { console.error('scenario: ' + Object.keys(scenarios).join(' | ') + ' | webhooks'); process.exit(2); }
  console.log(`== ${name}  payer=${kp.publicKey().slice(0, 8)}…  network=TESTNET`);
  try { await scenarios[name](); } catch (e) { console.error('ERROR:', redact(String(e.message ?? e))); process.exitCode = 1; }
  const f = new URL('./gaian-g0-findings.json', import.meta.url); const all = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; all['pay.' + name] = out; fs.writeFileSync(f, JSON.stringify(all, null, 2));
}
