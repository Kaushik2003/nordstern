import { describe, expect, it, vi } from 'vitest';
import { HttpClient, validateBaseUrl } from '../src/http.js';
import {
  AbortedError, AmountOutOfLimitsError, ApiError, InvalidParameterError, InvalidResponseError, NetworkError, NotFoundError,
  RateLimitedError, ServiceUnavailableError, TimeoutError,
} from '../src/index.js';

const BASE = 'https://api.example.com/aggregator';
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function client(fetchImpl: typeof fetch, extra: Partial<ConstructorParameters<typeof HttpClient>[0]> = {}) {
  const sleeps: number[] = [];
  const c = new HttpClient({ baseUrl: BASE, fetch: fetchImpl, sleep: async (ms) => { sleeps.push(ms); }, random: () => 1, ...extra });
  return { c, sleeps };
}

describe('base URL safety', () => {
  it('requires https (localhost exempt), rejects credentials/query/garbage', () => {
    expect(validateBaseUrl('https://api.example.com/x/')).toBe('https://api.example.com/x');
    expect(validateBaseUrl('http://localhost:3005')).toBe('http://localhost:3005');
    expect(validateBaseUrl('http://127.0.0.1:3005')).toBe('http://127.0.0.1:3005');
    for (const bad of ['http://api.example.com', 'ftp://x.com', 'https://user:pw@x.com', 'https://x.com?a=1', 'not a url', 'http://localhost.evil.com']) {
      expect(() => validateBaseUrl(bad), bad).toThrow(InvalidParameterError);
    }
    expect(validateBaseUrl('http://staging.internal', true)).toBe('http://staging.internal');
  });
});

describe('request building', () => {
  it('builds URL + query, sends only CORS-safe headers, refuses redirects, parses JSON', async () => {
    const f = vi.fn(async () => json(200, { ok: 1 }));
    const { c } = client(f as unknown as typeof fetch);
    expect(await c.get('/v1/anchors', { query: { asset: 'USDC', rail: undefined, n: 2 } })).toEqual({ ok: 1 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/v1/anchors?asset=USDC&n=2`);
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({ Accept: 'application/json' }); // no custom headers ⇒ no surprise CORS preflight
  });
  it('POST sends a JSON body + Content-Type, and an Idempotency-Key when given', async () => {
    const f = vi.fn(async () => json(200, {}));
    const { c } = client(f as unknown as typeof fetch);
    await c.post('/v1/quotes', { body: { a: 1 }, idempotencyKey: 'k1' });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json', 'Idempotency-Key': 'k1' });
  });
  it('rejects a path that could escape the base', async () => {
    const { c } = client((async () => json(200, {})) as typeof fetch);
    const seen: string[] = [];
    const spy = client((async (u: string) => { seen.push(u); return json(200, {}); }) as unknown as typeof fetch).c;
    await spy.get('//evil.com/x');
    expect(new URL(seen[0]!).host).toBe('api.example.com'); // never re-hosted by a protocol-relative path
    await expect(c.get('v1/x')).rejects.toThrow(InvalidParameterError);
  });
});

describe('error mapping', () => {
  it('maps API errors with codes, never leaking request data', async () => {
    const { c } = client((async () => json(422, { error: { code: 'amount_out_of_limits', message: 'bad amount', details: [{ anchorId: 'a' }] } })) as typeof fetch);
    const e: any = await c.post('/v1/quotes', { body: { secret: 'S3CRET' } }).catch((x: any) => x);
    expect(e).toBeInstanceOf(AmountOutOfLimitsError);
    expect(e.context.details).toEqual([{ anchorId: 'a' }]);
    expect(JSON.stringify(e)).not.toContain('S3CRET');
    expect(e.message).not.toContain('S3CRET');
  });
  it('404 → NotFoundError; HTML error pages still map by status', async () => {
    const { c } = client((async () => json(404, { error: { code: 'quote_not_found', message: 'x' } })) as typeof fetch);
    await expect(c.get('/v1/quotes/x')).rejects.toBeInstanceOf(NotFoundError);
    const html = client((async () => new Response('<html>502</html>', { status: 500 })) as typeof fetch).c;
    await expect(html.post('/v1/quotes')).rejects.toBeInstanceOf(ApiError);
  });
  it('malformed 200 bodies become InvalidResponseError (non-JSON, empty, oversized)', async () => {
    for (const make of [() => new Response('<html>', { status: 200 }), () => new Response('', { status: 200 }), () => new Response('x'.repeat(1_048_577), { status: 200 }),
      () => new Response('{}', { status: 200, headers: { 'content-length': '99999999' } })]) {
      await expect(client((async () => make()) as typeof fetch).c.get('/v1/x')).rejects.toBeInstanceOf(InvalidResponseError);
    }
  });
  it('connection failures become NetworkError with the cause preserved but not in the message', async () => {
    const cause = new TypeError('fetch failed: ECONNREFUSED https://user:pw@host/?token=1');
    const e: any = await client((async () => { throw cause; }) as typeof fetch, { maxRetries: 0 }).c.get('/v1/x').catch((x: any) => x);
    expect(e).toBeInstanceOf(NetworkError);
    expect(e.cause).toBe(cause);
    expect(e.message).not.toMatch(/token|pw/);
    expect(JSON.stringify(e)).not.toMatch(/token|pw/);
  });
});

describe('retry policy (safe reads only)', () => {
  it('GET retries 503 then succeeds, with jittered exponential backoff', async () => {
    const f = vi.fn().mockResolvedValueOnce(json(503, {})).mockResolvedValueOnce(json(503, {})).mockResolvedValueOnce(json(200, { ok: true }));
    const { c, sleeps } = client(f as unknown as typeof fetch);
    expect(await c.get('/v1/anchors')).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([250, 500]);
  });
  it('gives up after maxRetries and surfaces the typed error', async () => {
    const f = vi.fn(async () => json(503, {}));
    const e: any = await client(f as unknown as typeof fetch, { maxRetries: 1 }).c.get('/v1/anchors').catch((x: any) => x);
    expect(e).toBeInstanceOf(ServiceUnavailableError);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('honours Retry-After on 429 (capped), as a safe read', async () => {
    const f = vi.fn().mockResolvedValueOnce(json(429, {}, { 'retry-after': '3' })).mockResolvedValueOnce(json(200, {}));
    const { c, sleeps } = client(f as unknown as typeof fetch);
    await c.get('/v1/anchors');
    expect(sleeps).toEqual([3000]);
    const big = vi.fn().mockResolvedValueOnce(json(429, {}, { 'retry-after': '9999' })).mockResolvedValueOnce(json(200, {}));
    const r = client(big as unknown as typeof fetch);
    await r.c.get('/v1/anchors');
    expect(r.sleeps).toEqual([10_000]);
  });
  it('does NOT retry non-transient errors (400/404/422/500)', async () => {
    for (const status of [400, 404, 422, 500]) {
      const f = vi.fn(async () => json(status, {}));
      await client(f as unknown as typeof fetch).c.get('/v1/x').catch(() => {});
      expect(f, String(status)).toHaveBeenCalledTimes(1);
    }
  });
  it('NEVER retries a write by default — a duplicate payment/quote is worse than an error', async () => {
    for (const make of [() => json(503, {}), () => { throw new TypeError('network'); }]) {
      const f = vi.fn(async () => make());
      await client(f as unknown as typeof fetch).c.post('/v1/anything', { body: { x: 1 } }).catch(() => {});
      expect(f).toHaveBeenCalledTimes(1);
    }
  });
  it('a write retries only when that call opts in with retry:"safe"', async () => {
    const f = vi.fn().mockResolvedValueOnce(json(503, {})).mockResolvedValueOnce(json(200, { quotes: [] }));
    await client(f as unknown as typeof fetch).c.post('/v1/quotes', { body: {}, retry: 'safe' });
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('timeouts and cancellation', () => {
  it('times out a hung request with TimeoutError, then retries a safe read', async () => {
    const f = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))));
    const e: any = await client(f as unknown as typeof fetch, { timeoutMs: 20, maxRetries: 1 }).c.get('/v1/x').catch((x: any) => x);
    expect(e).toBeInstanceOf(TimeoutError);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('times out while reading a stalled body', async () => {
    const f = (async (_u: string, init: RequestInit) => {
      const body = new ReadableStream({ start(ctrl) { init.signal!.addEventListener('abort', () => ctrl.error(new DOMException('aborted', 'AbortError'))); } });
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    await expect(client(f, { timeoutMs: 20, maxRetries: 0 }).c.get('/v1/x')).rejects.toBeInstanceOf(TimeoutError);
  });
  it('caller abort → AbortedError, never retried, even for reads', async () => {
    const ac = new AbortController();
    const f = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))));
    const p = client(f as unknown as typeof fetch, { timeoutMs: 5000 }).c.get('/v1/x', { signal: ac.signal });
    setTimeout(() => ac.abort(), 10);
    await expect(p).rejects.toBeInstanceOf(AbortedError);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('an already-aborted signal never touches the network', async () => {
    const f = vi.fn();
    const ac = new AbortController(); ac.abort();
    await expect(client(f as unknown as typeof fetch).c.get('/v1/x', { signal: ac.signal })).rejects.toBeInstanceOf(AbortedError);
    expect(f).not.toHaveBeenCalled();
  });
  it('abort during retry backoff stops immediately', async () => {
    const ac = new AbortController();
    const f = vi.fn(async () => json(503, {}));
    const c = new HttpClient({ baseUrl: BASE, fetch: f as unknown as typeof fetch, sleep: () => new Promise((r) => setTimeout(r, 5000)), random: () => 1 });
    const p = c.get('/v1/x', { signal: ac.signal });
    setTimeout(() => ac.abort(), 10);
    await expect(p).rejects.toBeInstanceOf(AbortedError);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('RateLimitedError surface', () => {
  it('exposes retryAfterMs when retries are exhausted', async () => {
    const e: any = await client((async () => json(429, {}, { 'retry-after': '2' })) as typeof fetch, { maxRetries: 0 }).c.get('/v1/x').catch((x: any) => x);
    expect(e).toBeInstanceOf(RateLimitedError);
    expect(e.retryAfterMs).toBe(2000);
  });
});
