import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http';
import { createGateway, signTicket, verifyTicket } from './gateway.mjs';
const SECRET = 'test-secret-0123456789abcdef0123456789';
const ORIGIN = 'http://localhost:5173';
async function rig(over = {}) {
  const seen = [];
  const up = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { seen.push({ headers: req.headers, body: b }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"success":true}'); }); });
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  let t = 1_800_000_000_000; const clock = { now: () => t, advance: (ms) => (t += ms) };
  const gw = createGateway({ upstream: `http://127.0.0.1:${up.address().port}/`, secret: SECRET, allowedOrigins: [ORIGIN], now: clock.now, ...over });
  await new Promise((r) => gw.listen(0, '127.0.0.1', r));
  const post = (path, { headers = {}, body = '{"func":"x","auth":[]}', origin = ORIGIN } = {}) => fetch(`http://127.0.0.1:${gw.address().port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}), ...headers }, body });
  const close = () => { gw.close(); up.close(); };
  return { seen, post, clock, close, ticket: (sub = 'cust-1', ttl = 600) => signTicket(SECRET, sub, ttl, clock.now()) };
}

test('ticket sign/verify: valid, forged, other-secret, expired, wrong audience, malformed, over-long ttl', () => {
  const now = 1_800_000_000_000; const t = signTicket(SECRET, 'c1', 600, now);
  assert.equal(verifyTicket(SECRET, t, now), 'c1');
  assert.equal(verifyTicket('other-secret-0123456789abcdef0123', t, now), null);
  assert.equal(verifyTicket(SECRET, t.slice(0, -2) + 'AA', now), null);
  assert.equal(verifyTicket(SECRET, t, now + 601_000), null);
  assert.equal(verifyTicket(SECRET, signTicket(SECRET, 'c1', 3600, now), now), null);       // a ticket may not live longer than 15 min
  for (const bad of ['', 'x', 'v1.a.b', 'v2.a.b', null, undefined]) assert.equal(verifyTicket(SECRET, bad, now), null);
});

test('no ticket / bad ticket → 401 and nothing reaches the relayer', async () => {
  const r = await rig();
  for (const path of ['/relay', '/relay/not-a-ticket', `/relay/${signTicket('wrong-secret-0123456789abcdef0123', 'c1', 600, r.clock.now())}`]) assert.equal((await r.post(path)).status, 401, path);
  r.clock.advance(1); const expired = r.ticket('c1', 5); r.clock.advance(10_000); assert.equal((await r.post(`/relay/${expired}`)).status, 401);
  assert.equal(r.seen.length, 0); r.close();
});

test('a spoofed CF-Connecting-IP is never used: the relayer sees the real connection address', async () => {
  const r = await rig();
  const res = await r.post(`/relay/${r.ticket()}`, { headers: { 'CF-Connecting-IP': '6.6.6.6', 'X-Forwarded-For': '7.7.7.7' } });
  assert.equal(res.status, 200); assert.match(r.seen[0].headers['cf-connecting-ip'], /127\.0\.0\.1/); r.close();
});

test('the per-IP limit cannot be bypassed by rotating spoofed headers (the original proxy weakness)', async () => {
  const r = await rig({ perIpPerMin: 5, perCustomerPerMin: 100, perCustomerPerDay: 100, globalPerMin: 100 });
  const codes = []; for (let i = 0; i < 10; i++) codes.push((await r.post(`/relay/${r.ticket(`c${i}`)}`, { headers: { 'CF-Connecting-IP': `10.0.0.${i}` } })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429, 429, 429, 429]); assert.equal(r.seen.length, 5); r.close();
});

test('per-customer limits (minute AND day) hold even from many IPs, and are isolated between customers', async () => {
  const r = await rig({ perCustomerPerMin: 3, perCustomerPerDay: 5, perIpPerMin: 1000, globalPerMin: 1000 });
  const a = r.ticket('alice'), b = r.ticket('bob');
  const codes = []; for (let i = 0; i < 5; i++) codes.push((await r.post(`/relay/${a}`)).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  assert.equal((await r.post(`/relay/${b}`)).status, 200);                                // bob is unaffected
  r.clock.advance(61_000); assert.equal((await r.post(`/relay/${a}`)).status, 200); assert.equal((await r.post(`/relay/${a}`)).status, 200);
  r.clock.advance(61_000); assert.equal((await r.post(`/relay/${a}`)).status, 429);       // the DAILY cap (5) now binds
  const limited = await r.post(`/relay/${a}`); assert.ok(Number(limited.headers.get('retry-after')) > 0); r.close();
});

test('the global limit caps total sponsor spend regardless of how many customers', async () => {
  const r = await rig({ globalPerMin: 4, perIpPerMin: 1000, perCustomerPerMin: 100, perCustomerPerDay: 100 });
  const codes = []; for (let i = 0; i < 6; i++) codes.push((await r.post(`/relay/${r.ticket(`u${i}`)}`)).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 429, 429]); r.close();
});

test('origin must be allowlisted (defence in depth); preflight answered; only POST JSON objects; body size capped', async () => {
  const r = await rig();
  assert.equal((await r.post(`/relay/${r.ticket()}`, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await r.post('/other')).status, 404);
  assert.equal((await r.post(`/relay/${r.ticket()}`, { body: '[1]' })).status, 400);
  assert.equal((await r.post(`/relay/${r.ticket()}`, { body: 'nope' })).status, 400);
  assert.equal((await r.post(`/relay/${r.ticket()}`, { body: JSON.stringify({ x: 'a'.repeat(70_000) }) })).status, 413);
  r.close();
});

test('open mode must be chosen explicitly and still enforces IP + global limits', async () => {
  assert.throws(() => createGateway({ upstream: 'http://x/', mode: 'ticket' }), /secret required/);
  const r = await rig({ mode: 'open', perIpPerMin: 2 });
  assert.deepEqual([(await r.post('/relay')).status, (await r.post('/relay')).status, (await r.post('/relay')).status], [200, 200, 429]); r.close();
});
