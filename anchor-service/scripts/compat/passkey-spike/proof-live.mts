// LIVE check (testnet): a real passkey smart wallet proves ownership via the identity service's contract-wallet proof, verified by
// the NETWORK (enforcing-mode simulation). Run: npx tsx proof-live.mts   (needs puppeteer-core, esbuild, a funded testnet source account via friendbot)
import http from 'node:http'; import fs from 'node:fs'; import { execSync } from 'node:child_process'; import puppeteer from 'puppeteer-core'; import { Keypair } from '@stellar/stellar-sdk';
import { buildContractChallenge, newContractNonce, verifyContractChallenge } from '../../../../platform/api/src/lib/walletProof.ts';
const RPC = 'https://soroban-testnet.stellar.org'; const rpc = async (method: string, params: unknown) => (await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json() as any).result;
const kp = Keypair.random(); await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);        // an existing account for the (never-submitted) simulation source
const issued = new Map<string, { nonce: string; exp: number }>();
const bundle = execSync('npx esbuild proof.js --bundle --format=esm --platform=browser --define:global=globalThis --inject:./buffer-shim.js', { encoding: 'utf8', cwd: new URL('.', import.meta.url).pathname, maxBuffer: 1 << 28 });
const srv = http.createServer(async (rq, rs) => {
  const send = (b: unknown, t = 'application/json') => { rs.writeHead(200, { 'content-type': t }); rs.end(typeof b === 'string' ? b : JSON.stringify(b)); };
  if (rq.url === '/') return send('<!doctype html><title>proof</title><script type="module" src="/b.js"></script>', 'text/html');
  if (rq.url === '/b.js') return send(bundle, 'text/javascript');
  let body = ''; for await (const c of rq) body += c; const j = JSON.parse(body || '{}');
  if (rq.url === '/proof/challenge') { const exp = Number((await rpc('getLatestLedger', {})).sequence) + 60; const nonce = newContractNonce(); issued.set(j.address, { nonce, exp }); return send({ entryXdr: buildContractChallenge(j.address, nonce, exp, 'testnet'), expiryLedger: exp }); }
  if (rq.url === '/proof/verify') { const i = issued.get(j.address)!; const ok = await verifyContractChallenge(j.signed ?? '', j.address, i.nonce, i.exp, 'testnet', { simulationSource: kp.publicKey(), simulate: async (tx) => { const r = await rpc('simulateTransaction', { transaction: tx }); return { error: r?.error }; } }); return send({ ok }); }
});
await new Promise<void>((r) => srv.listen(5174, r));
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); const cdp = await page.createCDPSession(); await cdp.send('WebAuthn.enable');
await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await page.goto('http://localhost:5174/'); await new Promise((r) => setTimeout(r, 1500));
const deployer = Keypair.random(); await fetch(`https://friendbot.stellar.org?addr=${deployer.publicKey()}`);
const cfg = { rpcUrl: RPC, passphrase: 'Test SDF Network ; September 2015', wasmHash: process.env.WASM_HASH ?? 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1', verifier: process.env.WEBAUTHN_VERIFIER ?? 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F', deployerSecret: deployer.secret() };
const res: any = await page.evaluate((c) => (window as any).proof(c).catch((e: any) => ({ error: String(e?.message || e) })), cfg);
console.log(JSON.stringify(res)); await b.close(); srv.close();
const pass = res?.good?.ok === true && res?.unsigned?.ok === false; console.log(pass ? 'PASS: network accepted the passkey proof; unsigned refused' : 'FAIL'); process.exit(pass ? 0 : 1);
