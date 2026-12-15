#!/usr/bin/env node
// Authenticating gateway in front of the relayer proxy. WHY: the Smart Account Kit proxy trusts the `CF-Connecting-IP`
// header for its per-IP rate limit and per-IP API-key minting. That is only safe behind Cloudflare; anywhere else a client
// can send its own header and get unlimited fresh identities (demonstrated: 25 distinct spoofed IPs, no 429). CORS is a
// browser convention, not authentication. This gateway:
//   1. STRIPS any client-supplied CF-Connecting-IP and sets it from the real connection (or a configured trusted-proxy hop);
//   2. requires a short-lived, HMAC-signed TICKET (issued by the business-server to an authenticated customer) in the path;
//   3. rate-limits per customer (per minute AND per day), per IP and globally, BEFORE anything is forwarded;
//   4. caps body size and accepts only POST JSON; unknown origins get 403 (defence in depth only).
// Ticket: v1.<base64url(JSON{sub,exp,aud:"relayer"})>.<base64url(HMAC-SHA256(secret, payload))>. `mode:"open"` (no ticket) is for
// local demos only and must be chosen explicitly.
import { pathToFileURL } from 'node:url';
import http from 'node:http';
import crypto from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
export function signTicket(secret, sub, ttlSec = 600, now = Date.now()) {
  const payload = b64u(JSON.stringify({ sub, aud: 'relayer', iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + ttlSec }));
  return `v1.${payload}.${b64u(crypto.createHmac('sha256', secret).update(payload).digest())}`;
}
export function verifyTicket(secret, ticket, now = Date.now()) {
  const parts = String(ticket).split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const want = crypto.createHmac('sha256', secret).update(parts[1]).digest();
  let got; try { got = Buffer.from(parts[2], 'base64url'); } catch { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let p; try { p = JSON.parse(Buffer.from(parts[1], 'base64url').toString()); } catch { return null; }
  if (p.aud !== 'relayer' || typeof p.sub !== 'string' || !p.sub || typeof p.exp !== 'number' || typeof p.iat !== 'number') return null;
  const sec = Math.floor(now / 1000);
  if (p.exp <= sec || p.exp - p.iat > 900 || p.iat > sec + 30) return null;
  return p.sub;
}

class Window {   // fixed-window counter
  constructor(ms) { this.ms = ms; this.m = new Map(); }
  hit(key, limit, now) { const e = this.m.get(key); if (!e || now - e.at >= this.ms) { this.m.set(key, { at: now, n: 1 }); return { ok: true }; }
    if (e.n >= limit) return { ok: false, retry: Math.ceil((e.at + this.ms - now) / 1000) }; e.n++; return { ok: true }; }
  sweep(now) { for (const [k, e] of this.m) if (now - e.at >= this.ms) this.m.delete(k); }
}

export function createGateway(o) {
  const c = { mode: 'ticket', perCustomerPerMin: 6, perCustomerPerDay: 12, perIpPerMin: 20, globalPerMin: 60, trustedProxyHops: 0, maxBody: 64 * 1024, now: Date.now, allowedOrigins: [], ...o };
  if (!c.upstream) throw new Error('upstream required');
  if (c.mode === 'ticket' && !c.secret) throw new Error('secret required in ticket mode');
  const min = { cust: new Window(60_000), ip: new Window(60_000), glob: new Window(60_000) }, day = new Window(86_400_000);
  const clientIp = (req) => { const hops = c.trustedProxyHops; if (hops > 0) { const xs = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean); if (xs.length >= hops) return xs[xs.length - hops]; } return req.socket.remoteAddress ?? 'unknown'; };
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const send = (code, body, extra = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...(origin && c.allowedOrigins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}), ...extra }); res.end(JSON.stringify(body)); };
    if (origin && !c.allowedOrigins.includes(origin)) return send(403, { success: false, error: 'Origin is not allowed' });
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...(origin ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'Content-Type, X-Client-Name, X-Client-Version', vary: 'Origin' } : {}) }); return res.end(); }
    if (req.method !== 'POST') return send(405, { success: false, error: 'POST only' });
    const m = /^\/relay(?:\/([^/]+))?\/?$/.exec(new URL(req.url, 'http://x').pathname);
    if (!m) return send(404, { success: false, error: 'not found' });
    const now = c.now(); let who;
    if (c.mode === 'ticket') { who = m[1] ? verifyTicket(c.secret, m[1], now) : null; if (!who) return send(401, { success: false, error: 'A valid relayer ticket is required' }); }
    else who = 'open';
    const ip = clientIp(req);
    for (const w of [min.cust, min.ip, min.glob, day]) if (Math.random() < 0.01) w.sweep(now);
    const checks = [['customer', min.cust, `c:${who}`, c.perCustomerPerMin], ['customer-day', day, `d:${who}`, c.perCustomerPerDay], ['ip', min.ip, `i:${ip}`, c.perIpPerMin], ['global', min.glob, 'g', c.globalPerMin]];
    if (c.mode === 'open') checks.splice(0, 2);          // no customer identity in open mode
    for (const [name, w, key, limit] of checks) { const r = w.hit(key, limit, now); if (!r.ok) return send(429, { success: false, error: `Rate limit exceeded (${name})` }, { 'retry-after': String(r.retry) }); }
    const chunks = []; let size = 0;
    for await (const ch of req) { size += ch.length; if (size > c.maxBody) return send(413, { success: false, error: 'Body too large' }); chunks.push(ch); }
    let body; try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return send(400, { success: false, error: 'JSON body required' }); }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return send(400, { success: false, error: 'JSON object required' });
    try {
      const up = await fetch(c.upstream, { method: 'POST', signal: AbortSignal.timeout(c.upstreamTimeoutMs ?? 400_000),
        headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}), 'CF-Connecting-IP': ip },   // the client's own value was never read
        body: JSON.stringify(body) });
      const text = await up.text(); res.writeHead(up.status, { 'content-type': up.headers.get('content-type') ?? 'application/json', ...(origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}) }); res.end(text);
    } catch { send(502, { success: false, error: 'Relayer unavailable' }); }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {   // pathToFileURL, so it also matches on Windows
  const e = process.env;
  const mode = e.GATEWAY_MODE ?? 'ticket';
  const gw = createGateway({ upstream: e.RELAYER_UPSTREAM ?? 'http://127.0.0.1:8787/', mode, secret: e.RELAYER_TICKET_SECRET,
    allowedOrigins: (e.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://localhost:3001').split(',').map((s) => s.trim()).filter(Boolean), trustedProxyHops: Number(e.TRUSTED_PROXY_HOPS ?? 0) });
  const port = Number(e.GATEWAY_PORT ?? 8788); gw.listen(port, () => console.log(`relayer gateway on :${port} (mode ${mode}, upstream ${e.RELAYER_UPSTREAM ?? 'http://127.0.0.1:8787/'})`));
}
