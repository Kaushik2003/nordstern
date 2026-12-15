// Offline checks of the signing code (no network, no credentials). Run: node --test scripts/gaian-g0/selftest.mjs
import test from 'node:test'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
import { canonicalBody, sign, b64urlPadded, makeClient, redactor } from './hmac.mjs';

test('canonical body sorts top-level keys and is compact; empty for no body', () => {
  assert.equal(canonicalBody({ b: 1, a: { z: 1, y: 2 } }), '{"a":{"z":1,"y":2},"b":1}');   // only TOP-LEVEL keys are sorted
  assert.equal(canonicalBody(undefined), ''); assert.equal(canonicalBody(null), ''); assert.equal(canonicalBody({}), '');   // live finding: {} must be sent as no body
});
test('signature is base64url WITH padding, from the exact message order', () => {
  const r = sign({ apiKey: 'K', secret: 'S', method: 'post', path: '/api/v2/quote', query: '', body: { b: 2, a: 1 }, timestamp: '1700000000' });
  assert.equal(r.message, 'KPOST/api/v2/quote{"a":1,"b":2}1700000000');
  const want = crypto.createHmac('sha256', 'S').update(r.message).digest('base64').replace(/\+/g, '-').replace(/\//g, '_');
  assert.equal(r.signature, want); assert.match(r.signature, /=$/);          // 32-byte digest => 44 chars with one '='
  assert.ok(!/[+/]/.test(r.signature));
});
test('node digest("base64url") would be WRONG (strips padding): ours differs from it', () => {
  const r = sign({ apiKey: 'K', secret: 'S', method: 'GET', path: '/p', timestamp: '1' });
  assert.notEqual(r.signature, crypto.createHmac('sha256', 'S').update(r.message).digest('base64url'));
});
test('query is included raw (no "?")', () => { assert.equal(sign({ apiKey: 'K', secret: 'S', method: 'GET', path: '/p', query: 'a=1&b=2', timestamp: '9' }).message, 'KGET/pa=1&b=29'); });
test('the client signs and sends the SAME canonical body, and never leaks the key pair', async () => {
  let seen; const fetchImpl = async (url, init) => { seen = { url, init }; return new Response('{"ok":true}', { status: 200 }); };
  const c = makeClient({ baseUrl: 'https://x.test/', apiKey: 'PUBKEY123', secret: 'SECRETXYZ', now: () => 1700000000, fetchImpl });
  const r = await c.call('POST', '/api/v2/orders', { body: { quoteId: 'q', sourceAsset: 'USDC' } });
  assert.equal(r.status, 200); assert.equal(seen.url, 'https://x.test/api/v2/orders'); assert.equal(seen.init.body, '{"quoteId":"q","sourceAsset":"USDC"}');
  assert.equal(seen.init.headers['X-Gaian-Signature'], sign({ apiKey: 'PUBKEY123', secret: 'SECRETXYZ', method: 'POST', path: '/api/v2/orders', body: { quoteId: 'q', sourceAsset: 'USDC' }, timestamp: '1700000000' }).signature);
  assert.ok(!JSON.stringify(r).includes('SECRETXYZ'));
});
test('network errors and bodies are redacted', async () => {
  const c = makeClient({ baseUrl: 'https://x.test', apiKey: 'PUBKEY123', secret: 'SECRETXYZ', fetchImpl: async () => { throw new Error('boom SECRETXYZ PUBKEY123'); } });
  const r = await c.call('GET', '/p'); assert.equal(r.status, 0); assert.ok(!r.error.includes('SECRETXYZ') && !r.error.includes('PUBKEY123'));
  assert.equal(redactor('secret1', 'tokenAB')('xsecret1xtokenAB'), 'x[REDACTED]x[REDACTED]');
});
