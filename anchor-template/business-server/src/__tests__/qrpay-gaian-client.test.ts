import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { GaianProvider, canonicalBody, signRequest, b64urlPadded } from '../qrpay/gaian/client.js';
import { ProviderAuthError, ProviderRateLimitedError, ProviderRejectedError, ProviderUnknownError } from '../qrpay/provider.js';

const KEY = 'gaian_TESTKEY0123456789ab==', SECRET = 'TESTSECRET0123456789abcdefghijklmnopqrstu=';
const resp = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
function make(handler: (url: string, init: RequestInit) => Promise<Response> | Response, o: { now?: number } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return handler(url, init); }) as unknown as typeof fetch;
  return { p: new GaianProvider({ apiKey: KEY, secret: SECRET, fetchImpl, now: () => o.now ?? 1_700_000_000_000 }), calls };
}
const hdr = (c: { init: RequestInit }, k: string) => (c.init.headers as Record<string, string>)[k];

describe('signing (verified live against the sandbox)', () => {
  it('canonical body sorts top-level keys, is compact, and treats {} / undefined as no body', () => {
    expect(canonicalBody({ b: 1, a: { z: 1, y: 2 } })).toBe('{"a":{"z":1,"y":2},"b":1}'); expect(canonicalBody({})).toBe(''); expect(canonicalBody(undefined)).toBe('');
  });
  it('signature = base64url WITH padding over key+METHOD+path+query+body+timestamp', () => {
    const r = signRequest({ apiKey: 'K', secret: 'S', method: 'post', path: '/api/v2/quote', body: { b: 2, a: 1 }, timestamp: '1700000000' });
    const want = crypto.createHmac('sha256', 'S').update('KPOST/api/v2/quote{"a":1,"b":2}1700000000').digest('base64').replace(/\+/g, '-').replace(/\//g, '_');
    expect(r.signature).toBe(want); expect(r.signature.endsWith('=')).toBe(true); expect(r.signature).not.toBe(crypto.createHmac('sha256', 'S').update('KPOST/api/v2/quote{"a":1,"b":2}1700000000').digest('base64url'));
    expect(b64urlPadded(Buffer.from([0xfb, 0xff]))).toBe('-_8=');
  });
  it('sends the same canonical body it signed, a request id, the key, and a seconds timestamp; empty-object bodies are not sent', async () => {
    const { p, calls } = make(() => resp(200, { data: { quoteId: 'q', fiatAmount: 1, fiatCurrency: 'VND', settlementAmount: '1.0000000', expiresAt: 'x' } }));
    await p.quote({ userId: 'u', qr: 'QR', fiatAmount: 50000, country: 'VN', fromAddress: 'GADDR' });
    const c = calls[0]!; expect(JSON.parse(String(c.init.body))).toMatchObject({ chainId: 148, settlementCurrency: 'USDC', userId: 'u' });
    expect(String(c.init.body)).toBe(canonicalBody(JSON.parse(String(c.init.body)))); expect(hdr(c, 'X-Gaian-Timestamp')).toBe('1700000000'); expect(hdr(c, 'X-Gaian-Key')).toBe(KEY); expect(hdr(c, 'X-Request-ID')).toMatch(/^[0-9a-f-]{36}$/);
    const sig = signRequest({ apiKey: KEY, secret: SECRET, method: 'POST', path: '/api/v2/quote', body: JSON.parse(String(c.init.body)), timestamp: '1700000000' }).signature; expect(hdr(c, 'X-Gaian-Signature')).toBe(sig);
    const u = make(() => resp(200, { data: { userId: 'usr' } })); await u.p.ensureUser(); expect(u.calls[0]!.init.body).toBeUndefined(); expect(hdr(u.calls[0]!, 'content-type')).toBeUndefined();
  });
});

describe('testnet-only fence', () => {
  it('refuses a non-sandbox host and missing credentials', () => {
    expect(() => new GaianProvider({ apiKey: KEY, secret: SECRET, baseUrl: 'https://api.gaian.network' })).toThrow(/sandbox/);
    expect(() => new GaianProvider({ apiKey: '', secret: SECRET })).toThrow(/credentials/);
    expect(() => new GaianProvider({ apiKey: KEY, secret: SECRET, baseUrl: 'https://sandbox.gaian.network.evil.com' })).toThrow(/sandbox/);
  });
});

describe('error classification (what is safe to retry)', () => {
  const failWith = async (r: () => Response | Promise<Response>) => { const { p } = make(r); return p.placeOrder('q').catch((e) => e); };
  it('429 => rate limited with the provider hint (not executed)', async () => {
    const e = await failWith(() => resp(429, { error: { code: 'ERR_USER_RATE_LIMIT_EXCEEDED', message: 'Too many transactions: at most 4 per 60 seconds. Try again in 12 seconds.' } }));
    expect(e).toBeInstanceOf(ProviderRateLimitedError); expect(e.retryAfterSec).toBe(12);
    expect((await failWith(() => resp(429, {}, { 'retry-after': '30' }))).retryAfterSec).toBe(30);
  });
  it('409 / 4xx with a code => rejected (definitive)', async () => {
    const e = await failWith(() => resp(409, { error: { code: 'CONFLICT', message: 'order already submitted for this quote' } })); expect(e).toBeInstanceOf(ProviderRejectedError); expect(e.httpStatus).toBe(409); expect(e.code).toBe('CONFLICT');
    expect((await failWith(() => resp(403, { error: { code: 'NATIONALITY_REQUIRED', message: 'x' } }))).code).toBe('NATIONALITY_REQUIRED');
  });
  it('5xx, timeouts, network errors and unparseable bodies => UNKNOWN outcome (a write may have executed)', async () => {
    expect(await failWith(() => resp(500, { error: { code: 'INTERNAL_ERROR' } }))).toBeInstanceOf(ProviderUnknownError);
    expect(await failWith(() => { throw new TypeError('socket hang up'); })).toBeInstanceOf(ProviderUnknownError);
    expect(await failWith(() => resp(200, '<html>not json</html>'))).toBeInstanceOf(ProviderUnknownError);
    expect(await failWith(() => resp(200, { data: { orderId: 'o' } }))).toBeInstanceOf(ProviderUnknownError);       // malformed order: never trusted
    const hang = ((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))) as unknown as typeof fetch;
    const slow = new GaianProvider({ apiKey: KEY, secret: SECRET, timeoutMs: 20, fetchImpl: hang });
    expect(await slow.placeOrder('q').catch((e) => e)).toBeInstanceOf(ProviderUnknownError);
  });
  it('401 => auth error, and a large clock skew is called out (the usual cause)', async () => {
    const { p } = make(() => resp(401, { message: 'Signature verification failed' }, { date: new Date(1_700_000_000_000 + 90_000).toUTCString() }));
    const e = await p.ensureUser().catch((x) => x); expect(e).toBeInstanceOf(ProviderAuthError); expect(e.message).toMatch(/clock skew/);
  });
  it('NEVER leaks the key, secret, signature or KYC data into errors', async () => {
    const leak = (msg: string) => resp(400, { error: { code: 'X', message: msg } });
    const { p, calls } = make(() => leak(`bad request ${KEY} with ${SECRET}`));
    const e = await p.submitKyc('u', { email: 'secret.person@example.com', firstName: 'Zed', lastName: 'Q', dateOfBirth: '1990-01-01', nationality: 'PH', type: 'PASSPORT', nationalId: 'NID123456', expiryDate: '2032-01-01', addressLine1: '1 Street', city: 'C', countryOfResidence: 'PH', occupation: 'OCC1' }).catch((x) => x);
    const text = `${e.message} ${e.stack}`; for (const s of [KEY, SECRET, hdr(calls[0]!, 'X-Gaian-Signature'), 'secret.person@example.com', 'NID123456']) expect(text).not.toContain(s);
    expect(e.message).toContain('[redacted]');
  });
  it('wallet already registered maps to a distinct code', async () => {
    const { p } = make(() => resp(409, { message: 'wallet address already registed' })); const e = await p.registerWallet('u', 'G').catch((x) => x); expect(e.code).toBe('WALLET_TAKEN');
  });
});

describe('response mapping', () => {
  it('maps a real-shaped order, list (rounded expiry) and status', async () => {
    const order = { orderId: '6f3892f7-288d-4600-b0b5-03aafe5c9a18', status: 1, statusLabel: 'awaiting_deposit', depositAddress: 'GDEP', memo: '03aafe5c9a18', settlementAmount: '2.1313699', expiresAt: '2026-12-11T20:12:49.133Z', encodedTransaction: 'AAAA', tokenAddress: 'USDC:GBBD' };
    const { p } = make((url) => url.includes('/orders') && url.includes('page=') ? resp(200, { data: [{ orderId: 'o1', status: 'awaiting_deposit', fiatAmount: '50000.000000', fiatCurrency: 'VND', expiresAt: '2026-12-11T20:12:49Z', createdAt: '2026-12-11T20:09:49Z' }] }) : resp(200, { data: order }));
    expect((await p.placeOrder('q')).memo).toBe('03aafe5c9a18'); const l = await p.listOrders('u'); expect(l[0]).toMatchObject({ orderId: 'o1', fiatAmount: '50000.000000', expiresAt: '2026-12-11T20:12:49Z' });
  });
  it('verify maps 0/1/2 and rejects anything else', async () => {
    for (const [s, ok] of [[0, true], [1, true], [2, true], [7, false]] as const) { const { p } = make(() => resp(200, { data: { status: s, statusLabel: 'x', message: 'm' } })); const r = await p.verify('o', 'h').catch((e) => e); expect(r instanceof Error).toBe(!ok); }
  });
});
