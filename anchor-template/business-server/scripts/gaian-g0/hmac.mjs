// Gaian API v2 request signing (server-side only). Spec (developer.gaian.network/v2/authentication):
//   message   = apiKey + METHOD + path + query + canonicalBody + timestamp
//   signature = base64url(HMAC_SHA256(secret, message))  with the "=" PADDING KEPT (Node's digest('base64url') strips it => 401)
//   canonicalBody = JSON with top-level keys sorted alphabetically, compact; '' for GET / no body. Sign and SEND the same string.
import crypto from 'node:crypto';

export function canonicalBody(body) {
  // Found live: Gaian signs/expects NO body for an empty object (`{}` => 401 Signature verification failed). Send nothing instead.
  if (body === undefined || body === null || Object.keys(body).length === 0) return '';
  const sorted = Object.fromEntries(Object.keys(body).sort().map((k) => [k, body[k]]));
  return JSON.stringify(sorted);
}
export function b64urlPadded(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'); }
export function sign({ apiKey, secret, method, path, query = '', body, timestamp }) {
  const canon = canonicalBody(body);
  const message = apiKey + method.toUpperCase() + path + query + canon + timestamp;
  return { signature: b64urlPadded(crypto.createHmac('sha256', secret).update(message).digest()), canon, message };
}

// Never lets the key pair reach a log line, error, or the findings file.
export function redactor(...secrets) {
  const list = secrets.filter((x) => typeof x === 'string' && x.length >= 6);
  return (v) => { let s = typeof v === 'string' ? v : JSON.stringify(v); for (const x of list) s = s.split(x).join('[REDACTED]'); return s; };
}

export function makeClient({ baseUrl, apiKey, secret, now = () => Math.floor(Date.now() / 1000), fetchImpl = fetch }) {
  const redact = redactor(apiKey, secret);
  async function call(method, path, { query = '', body, timestamp, signWith } = {}) {
    const ts = String(timestamp ?? now());
    const { signature, canon } = sign({ apiKey, secret: signWith ?? secret, method, path, query, body, timestamp: ts });
    const headers = { 'X-Gaian-Key': apiKey, 'X-Gaian-Signature': signature, 'X-Gaian-Timestamp': ts, 'X-Request-ID': crypto.randomUUID(), accept: 'application/json' };
    if (canon) headers['content-type'] = 'application/json';
    const url = baseUrl.replace(/\/$/, '') + path + (query ? `?${query}` : '');
    const t0 = Date.now(); let res, text;
    try { res = await fetchImpl(url, { method, headers, body: canon || undefined }); text = await res.text(); }
    catch (e) { return { status: 0, ms: Date.now() - t0, error: redact(String(e?.message ?? e)), json: null }; }
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, ms: Date.now() - t0, json, text: json ? undefined : redact(text.slice(0, 300)), rateLimit: Object.fromEntries([...res.headers].filter(([k]) => /ratelimit|retry-after/i.test(k))) };
  }
  return { call, redact };
}
