import { AbortedError, errorFromResponse, InvalidParameterError, InvalidResponseError, NetworkError, NordsternError, TimeoutError } from './errors.js';

/**
 * Minimal HTTP layer. Security/reliability properties (each covered by tests):
 *  - https only (plain http allowed for localhost, or via explicit `allowInsecureHttp`)
 *  - no credentials in the base URL; redirects are refused (`redirect: 'error'`)
 *  - per-attempt timeout + caller AbortSignal; abort is never retried
 *  - retries ONLY safe reads (GET/HEAD) on network errors, 429 and 502/503/504, with capped
 *    exponential backoff + jitter and Retry-After honoured. Writes are NEVER retried unless the
 *    caller marks that specific call `retry: 'safe'` (e.g. an idempotent quote request).
 *  - response size capped; non-JSON / wrong-shape answers become InvalidResponseError
 *  - no custom request headers: browsers turn them into CORS preflights the gateway doesn't allow
 */
export interface HttpOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  allowInsecureHttp?: boolean;
  /** Test seams. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Default: 'safe' for GET/HEAD, 'never' otherwise. */
  retry?: 'safe' | 'never';
  /** Sent as `Idempotency-Key` (allowed by the gateway's CORS policy). */
  idempotencyKey?: string;
  /** application/x-www-form-urlencoded body (a CORS-safelisted type; used for Horizon). Mutually exclusive with `body`. */
  form?: Record<string, string>;
  /** Sent as `Authorization`. Never logged and never included in errors. */
  authorization?: string;
  /** Response format. Default 'json'. */
  as?: 'json' | 'text';
}

const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_RETRY_AFTER_MS = 10_000;
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/;

export function validateBaseUrl(raw: string, allowInsecureHttp = false): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new InvalidParameterError('Base URL is not a valid URL'); }
  if (u.username || u.password) throw new InvalidParameterError('Base URL must not contain credentials');
  if (u.search || u.hash) throw new InvalidParameterError('Base URL must not contain a query string or fragment');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (allowInsecureHttp || LOCAL_HOST.test(u.hostname)))) {
    throw new InvalidParameterError('Base URL must use https (http is only allowed for localhost)');
  }
  return u.toString().replace(/\/+$/, '');
}

export class HttpClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(opts: HttpOptions) {
    this.baseUrl = validateBaseUrl(opts.baseUrl, opts.allowInsecureHttp);
    const f = opts.fetch ?? globalThis.fetch;
    if (!f) throw new InvalidParameterError('No fetch implementation available: pass `fetch` in the client options');
    this.fetchImpl = opts.fetch ? opts.fetch : f.bind(globalThis);
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.maxRetries = Math.max(0, Math.min(opts.maxRetries ?? 2, 5));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = opts.random ?? Math.random;
  }

  get<T>(path: string, o: RequestOptions = {}): Promise<T> { return this.request<T>('GET', path, o); }
  post<T>(path: string, o: RequestOptions = {}): Promise<T> { return this.request<T>('POST', path, o); }

  async request<T>(method: string, path: string, o: RequestOptions = {}): Promise<T> {
    if (path !== '' && !path.startsWith('/')) throw new InvalidParameterError('Request path must be empty or start with "/"');
    const ctx = { method, path };
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) qs.set(k, String(v));
    const url = `${this.baseUrl}${path}${qs.size ? `?${qs}` : ''}`;
    const retryable = (o.retry ?? (method === 'GET' || method === 'HEAD' ? 'safe' : 'never')) === 'safe';
    const maxAttempts = retryable ? this.maxRetries + 1 : 1;

    for (let attempt = 1; ; attempt++) {
      if (o.signal?.aborted) throw new AbortedError(undefined, { context: ctx });
      let failure: NordsternError;
      let retryAfterMs: number | undefined;
      try {
        return await this.attempt<T>(url, method, o, ctx);
      } catch (e) {
        if (!(e instanceof NordsternError)) throw e;
        failure = e;
        retryAfterMs = (e as { retryAfterMs?: number }).retryAfterMs;
      }
      const transient = failure.code === 'network_error' || failure.code === 'timeout'
        || (failure.context.status !== undefined && RETRYABLE_STATUS.has(failure.context.status));
      if (!transient || attempt >= maxAttempts) throw failure;
      const backoff = Math.min(250 * 2 ** (attempt - 1), 4_000) * this.random(); // full jitter
      await this.sleepAbortable(retryAfterMs !== undefined ? Math.min(retryAfterMs, MAX_RETRY_AFTER_MS) : backoff, o.signal, ctx);
    }
  }

  private async attempt<T>(url: string, method: string, o: RequestOptions, ctx: { method: string; path: string }): Promise<T> {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, o.timeoutMs ?? this.timeoutMs);
    const onAbort = () => ctrl.abort();
    o.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (o.body !== undefined) headers['Content-Type'] = 'application/json';
      if (o.form !== undefined) headers['Content-Type'] = 'application/x-www-form-urlencoded';
      if (o.authorization) headers['Authorization'] = o.authorization;
      if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method, headers, redirect: 'error', signal: ctrl.signal,
          ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
          ...(o.form !== undefined ? { body: new URLSearchParams(o.form).toString() } : {}),
        });
      } catch (cause) {
        if (o.signal?.aborted) throw new AbortedError(undefined, { cause, context: ctx });
        if (timedOut) throw new TimeoutError(`Request timed out after ${o.timeoutMs ?? this.timeoutMs}ms`, { cause, context: ctx });
        throw new NetworkError('Could not reach the Nordstern API', { cause, context: ctx });
      }
      const text = await this.readBody(res, ctx);
      if (o.as === 'text') {
        if (!res.ok) throw errorFromResponse(res.status, undefined, ctx);
        if (text.length === 0) throw new InvalidResponseError('Server returned an empty response', { context: { ...ctx, status: res.status } });
        return text as unknown as T;
      }
      let json: unknown;
      if (text.length > 0) {
        try { json = JSON.parse(text); } catch (cause) {
          if (res.ok) throw new InvalidResponseError('Server returned a non-JSON response', { cause, context: { ...ctx, status: res.status } });
          json = undefined; // error pages (HTML from a proxy, etc.) fall through to a status-based error
        }
      }
      if (!res.ok) {
        const ra = Number(res.headers.get('retry-after'));
        throw errorFromResponse(res.status, json, ctx, Number.isFinite(ra) && ra >= 0 ? ra * 1000 : undefined);
      }
      if (json === undefined) throw new InvalidResponseError('Server returned an empty response', { context: { ...ctx, status: res.status } });
      return json as T;
    } catch (e) {
      // A timeout/abort that fires while the BODY is being read surfaces as a bare AbortError.
      if (!(e instanceof NordsternError)) {
        if (o.signal?.aborted) throw new AbortedError(undefined, { cause: e, context: ctx });
        if (timedOut) throw new TimeoutError(`Request timed out after ${o.timeoutMs ?? this.timeoutMs}ms`, { cause: e, context: ctx });
        throw new NetworkError('Could not reach the Nordstern API', { cause: e, context: ctx });
      }
      throw e;
    } finally {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
    }
  }

  private async readBody(res: Response, ctx: { method: string; path: string }): Promise<string> {
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
      throw new InvalidResponseError('Response too large', { context: { ...ctx, status: res.status } });
    }
    const text = await res.text();
    if (text.length > MAX_RESPONSE_BYTES) throw new InvalidResponseError('Response too large', { context: { ...ctx, status: res.status } });
    return text;
  }

  private sleepAbortable(ms: number, signal: AbortSignal | undefined, ctx: { method: string; path: string }): Promise<void> {
    if (!signal) return this.sleep(ms);
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(new AbortedError(undefined, { context: ctx }));
      signal.addEventListener('abort', onAbort, { once: true });
      this.sleep(ms).then(() => { signal.removeEventListener('abort', onAbort); resolve(); }, reject);
    });
  }
}
