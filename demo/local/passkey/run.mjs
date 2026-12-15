// Passkey smart wallet + SEP-45 login, headless and reproducible (Stellar TESTNET only).
//   1. bundles app.js (Smart Account Kit) for the browser   2. serves it plus a thin proxy to the anchor's SEP-45 endpoint
//   3. headless Chrome with a VIRTUAL WebAuthn authenticator: creates a passkey, deploys a Soroban smart wallet (C... address),
//      signs the SEP-45 challenge entry with the passkey (verified ON-CHAIN by the wallet contract), and receives the anchor's JWT.
// The proxy only splits/reassembles the challenge's concatenated auth entries for the browser; it adds no trust.
// usage: demo/local/up.sh must be running, then (in this dir) npm ci && node run.mjs   (set CHROME_PATH if Chrome is elsewhere)
import http from 'node:http'; import fs from 'node:fs'; import { fileURLToPath } from 'node:url'; import path from 'node:path';
import puppeteer from 'puppeteer-core'; import * as esbuild from 'esbuild'; import * as sdk from 'stellar-sdk-13';   // v13: the xdr accessors used to split the SEP-45 entries (the browser bundle uses the kit's own SDK)

const here = path.dirname(fileURLToPath(import.meta.url));
const ANCHOR = process.env.ANCHOR_URL ?? 'http://localhost:9000', HOME = new URL(ANCHOR).host, PORT = 5173;
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!fs.existsSync(CHROME)) { console.error(`Chrome not found at ${CHROME}; set CHROME_PATH`); process.exit(2); }

const bundle = (await esbuild.build({ entryPoints: [path.join(here, 'app.js')], bundle: true, write: false, format: 'esm', platform: 'browser', inject: [path.join(here, 'buffer-shim.js')], define: { global: 'globalThis' }, logLevel: 'error' })).outputFiles[0].text;

function split(b64) { const buf = Buffer.from(b64, 'base64'); const n = buf.readUInt32BE(0); const out = []; let off = 4;
  while (out.length < n) { let found = null; for (let L = off + 60; L <= buf.length; L += 4) { try { const e = sdk.xdr.SorobanAuthorizationEntry.fromXDR(buf.subarray(off, L)); if (Buffer.compare(Buffer.from(e.toXDR()), buf.subarray(off, L)) === 0) { found = [e, L]; break; } } catch {} } if (!found) throw new Error('split failed'); out.push({ e: found[0], raw: buf.subarray(off, found[1]) }); off = found[1]; }
  return out; }
const server = http.createServer(async (rq, rs) => {
  const u = new URL(rq.url, 'http://x'); const send = (c, b, t = 'application/json') => { rs.writeHead(c, { 'content-type': t }); rs.end(typeof b === 'string' ? b : JSON.stringify(b)); };
  try {
    if (u.pathname === '/') return send(200, '<!doctype html><title>passkey demo</title><script type="module" src="/bundle.js"></script>', 'text/html');
    if (u.pathname === '/bundle.js') return send(200, bundle, 'text/javascript');
    if (u.pathname === '/p/challenge') {
      const j = await (await fetch(`${ANCHOR}/sep45/auth?account=${u.searchParams.get('account')}&home_domain=${HOME}`)).json();
      if (!j.authorization_entries) { console.log('  anchor challenge error:', JSON.stringify(j).slice(0, 300)); return send(502, j); }
      const parts = split(j.authorization_entries);
      const idx = parts.findIndex((p) => sdk.Address.fromScAddress(p.e.credentials().address().address()).toString() === u.searchParams.get('account'));
      return send(200, { entries: parts.map((p) => p.raw.toString('base64')), clientIndex: idx });
    }
    if (u.pathname === '/p/token') {
      let body = ''; for await (const c of rq) body += c; const raws = JSON.parse(body).entries.map((b) => Buffer.from(b, 'base64'));
      const head = Buffer.alloc(4); head.writeUInt32BE(raws.length);
      const r = await fetch(`${ANCHOR}/sep45/auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ authorization_entries: Buffer.concat([head, ...raws]).toString('base64') }) });
      return send(200, { status: r.status, body: await r.json().catch(() => ({ text: 'unparseable' })) });
    }
    send(404, { error: 'not found' });
  } catch (e) { console.log('  proxy error:', String(e.message || e).slice(0, 300)); send(500, { error: String(e.message || e) }); }
}).listen(PORT);

// GASLESS when the sponsored relayer is up (infrastructure/relayer/run.sh on :8787): the user pays nothing. Otherwise a throwaway funded key pays the deployment.
const RELAYER = process.env.RELAYER_URL ?? 'http://localhost:8787';
const gasless = process.env.GASLESS !== '0' && (await fetch(RELAYER, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false));
const deployer = sdk.Keypair.random();
if (gasless) console.log(`gasless: wallet creation is sponsored by the relayer at ${RELAYER}`);
else console.log('NOT gasless (relayer not running): a throwaway key funded by friendbot pays the deployment:', (await fetch(`https://friendbot.stellar.org?addr=${deployer.publicKey()}`)).status);
const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); page.on('console', (m) => { const t = m.text(); if (/\[spike\]/.test(t)) console.log(' ', t.replace('[spike]', '•').slice(0, 200)); });
const cdp = await page.createCDPSession(); await cdp.send('WebAuthn.enable');
await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await page.goto(`http://localhost:${PORT}/`); await new Promise((r) => setTimeout(r, 1500));
const cfg = { rpcUrl: 'https://soroban-testnet.stellar.org', passphrase: 'Test SDF Network ; September 2015', wasmHash: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1', verifier: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F', ...(gasless ? { relayerUrl: RELAYER } : { deployerSecret: deployer.secret() }) };
const res = await page.evaluate((c) => window.spike(c).catch((e) => ({ error: String(e?.message || e) })), cfg);
await b.close(); server.close();
if (res.error) { console.error('FAIL', res.error); process.exit(1); }
const jwt = res.token?.body?.token; const sub = jwt ? JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).sub : null;
const ok = res.token?.status === 200 && sub === res.contractId;
if (ok) fs.writeFileSync(path.join(here, '..', '.demo', 'passkey-result.json'), JSON.stringify({ contractId: res.contractId, token: res.token }));   // read by ../contract-deposit.mjs (git-ignored)
console.log(`\n${ok ? 'PASS' : 'FAIL'}  SEP-45 JWT issued (HTTP ${res.token?.status}); sub == the passkey wallet's contract address: ${sub === res.contractId}`);
console.log(`      mode: ${gasless ? 'GASLESS (relayer-sponsored)' : 'self-funded deployer'}\n      smart wallet ${res.contractId}  (explorer: https://stellar.expert/explorer/testnet/contract/${res.contractId})`);
process.exit(ok ? 0 : 1);
