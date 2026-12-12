// Single-origin edge for the QR-payment browser e2e (stands in for Traefik + platform-api's customer endpoints). TESTNET harness only.
//   /biz/*  -> business-server      /api/v1/customer/me|wallets and /api/v1/internal/customers/:id/wallets -> stubs      anything else -> anchor-client
import http from 'node:http'; import fs from 'node:fs'; import crypto from 'node:crypto';

// ── TESTNET DEMO identity plane (stands in for platform-api, which this harness does not run) ─────────────────────────────
// /__login    sets a customer session cookie and opens "Pay abroad".      /__operator  sets an operator session cookie (role owner) for the console.
// Both cookies are HS256 JWTs signed with the same secret the business-server verifies. This exists ONLY in this local harness.
const SECRET = process.env.PLATFORM_JWT_ACCESS_SECRET ?? 'e2e-platform-jwt-secret-0123456789abcdef0123456789';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims) => { const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64({ ...claims, exp: Math.floor(Date.now() / 1000) + 8 * 3600 }); return `${h}.${p}.${crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`; };
const CONSOLE = process.env.CONSOLE_URL ?? 'http://localhost:3002';
const BIZ = Number(process.env.BIZ_PORT ?? 3000), CLIENT = Number(process.env.CLIENT_PORT ?? 3001), PORT = Number(process.env.EDGE_PORT ?? 9100);
const state = () => JSON.parse(fs.readFileSync(process.env.E2E_STATE ?? new URL('../.demo/qrpay-e2e-state.json', import.meta.url), 'utf8'));
const proxy = (req, res, port, path) => { const p = http.request({ host: '127.0.0.1', port, path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }); p.on('error', (e) => { res.writeHead(502); res.end(String(e)); }); req.pipe(p); };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'); const path = url.pathname + url.search; const json = (c, b) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
  if (url.pathname === '/__login') { res.writeHead(302, { 'set-cookie': `ns_customer=${jwt({ sub: 'cust-e2e', typ: 'customer' })}; Path=/; HttpOnly; SameSite=Lax`, location: '/pay' }); return res.end(); }
  if (url.pathname === '/__operator') { res.writeHead(302, { 'set-cookie': `ns_access=${jwt({ sub: 'op-demo', role: 'owner' })}; Path=/; HttpOnly; SameSite=Lax`, location: `${CONSOLE}/qr-payments` }); return res.end(); }
  if (url.pathname === '/api/v1/anchors/resolve') return json(200, { organizationId: 'org-demo', anchorId: 'demo', name: 'NordStern Demo (testnet)', slug: process.env.ANCHOR_SLUG ?? 'demo', status: 'live', role: 'owner' });
  if (url.pathname === '/api/v1/customer/me') return json(200, { id: 'cust-e2e', email: 'e2e@example.com', fullName: 'E2E Customer', kycStatus: 'approved' });
  if (url.pathname === '/api/v1/customer/wallets') return json(200, [{ id: 'w1', address: state().wallet, label: 'e2e', network: 'testnet', provenAt: new Date().toISOString(), createdAt: new Date().toISOString() }]);
  if (/^\/api\/v1\/internal\/customers\/[^/]+\/wallets$/.test(url.pathname)) return json(200, { addresses: [state().wallet] });
  if (url.pathname.startsWith('/api/v1/')) return json(404, { error: 'stub' });
  if (url.pathname.startsWith('/biz/')) return proxy(req, res, BIZ, path.slice(4));
  proxy(req, res, CLIENT, path);
}).listen(PORT, () => console.log('edge on', PORT));
