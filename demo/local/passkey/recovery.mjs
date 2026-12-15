// LIVE (testnet): passkey wallet (gasless via the relayer when up) -> add an offline backup key -> (A) transfer out with the passkey -> (B) "lose" the passkey, recover funds with the backup key only.
// usage: demo/local/up.sh running (for the ANCH treasury); relayer optional (infrastructure/relayer/run.sh); then `node recovery.mjs` here.
import puppeteer from 'puppeteer-core'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import * as esbuild from 'esbuild';
import * as sdk from 'stellar-sdk-13'; import * as sdk17 from '@stellar/stellar-sdk'; import * as kitMod from 'smart-account-kit';
const here = path.dirname(fileURLToPath(import.meta.url));
import { readFileSync } from 'node:fs';
const bundle = (await esbuild.build({ entryPoints: [path.join(here, 'recovery.js')], bundle: true, write: false, format: 'esm', platform: 'browser', inject: [path.join(here, 'buffer-shim.js')], define: { global: 'globalThis' }, logLevel: 'error' })).outputFiles[0].text;
http.createServer((rq, rs) => { const u = new URL(rq.url, 'http://x');
  if (u.pathname === '/recovery.html') { rs.writeHead(200, { 'content-type': 'text/html' }); return rs.end('<!doctype html><title>recovery</title><script type="module" src="/recovery.js"></script>'); }
  if (u.pathname === '/recovery.js') { rs.writeHead(200, { 'content-type': 'text/javascript' }); return rs.end(bundle); }
  rs.writeHead(404); rs.end(); }).listen(5173);
const env = Object.fromEntries(readFileSync(path.join(here, '..', '.demo', '.env.testnet'),'utf8').split('\n').filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1).replace(/^"|"$/g,'')]}));
const PASS = 'Test SDF Network ; September 2015', RPC = 'https://soroban-testnet.stellar.org';
const sleep = (ms) => new Promise(r => setTimeout(r, ms)); const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(ok ? '  PASS' : '  FAIL', n, x); };
const hz = new sdk.Horizon.Server('https://horizon-testnet.stellar.org'); const server = new sdk.rpc.Server(RPC);
const asset = new sdk.Asset(env.ASSET_CODE, env.ASSET_ISSUER_PUBLIC); const SAC = asset.contractId(PASS);
const balance = async (addr) => { const acc = await server.getAccount(env.DISTRIBUTION_PUBLIC); const tx = new sdk.TransactionBuilder(acc, { fee: '100', networkPassphrase: PASS }).addOperation(new sdk.Contract(SAC).call('balance', new sdk.Address(addr).toScVal())).setTimeout(30).build(); const r = await server.simulateTransaction(tx); return Number(sdk.scValToNative(r.result.retval)) / 1e7; };
const fundFromTreasury = async (to, amount) => { const kp = sdk.Keypair.fromSecret(env.DISTRIBUTION_SECRET); const acc = await server.getAccount(kp.publicKey());
  let tx = new sdk.TransactionBuilder(acc, { fee: '100', networkPassphrase: PASS }).addOperation(new sdk.Contract(SAC).call('transfer', new sdk.Address(kp.publicKey()).toScVal(), new sdk.Address(to).toScVal(), sdk.nativeToScVal(BigInt(Math.round(amount * 1e7)), { type: 'i128' }))).setTimeout(60).build();
  tx = await server.prepareTransaction(tx); tx.sign(kp); await server.sendTransaction(tx); for (let i = 0; i < 30; i++) { await sleep(2000); if ((await balance(to)) >= amount) return; } throw new Error('funding not visible'); };

// A classic destination ("my Freighter account") with a trustline, to prove assets can leave the smart wallet.
const dest = sdk.Keypair.random(); await fetch(`https://friendbot.stellar.org?addr=${dest.publicKey()}`); await sleep(5000);
{ const acc = await hz.loadAccount(dest.publicKey()); const t = new sdk.TransactionBuilder(acc, { fee: '100', networkPassphrase: PASS }).addOperation(sdk.Operation.changeTrust({ asset })).setTimeout(60).build(); t.sign(dest); await hz.submitTransaction(t); }
const destBalance = async () => Number((await hz.loadAccount(dest.publicKey())).balances.find(b => b.asset_code === env.ASSET_CODE)?.balance ?? 0);

const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); page.on('pageerror', (e) => console.log('  pageerror', String(e).slice(0, 200)));
const cdp = await page.createCDPSession(); await cdp.send('WebAuthn.enable');
const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await page.goto('http://localhost:5173/recovery.html'); await sleep(1500);
const cfg = { rpcUrl: RPC, passphrase: PASS, wasmHash: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1', verifier: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F', ed25519Verifier: 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4', relayerUrl: process.env.RELAYER_URL ?? 'http://localhost:8787' };

console.log('\n[1] create a passkey wallet (gas sponsored by the relayer)');
const { contractId } = await page.evaluate((c) => window.demo.create(c), cfg); check('smart wallet deployed', /^C/.test(contractId), contractId);
await fundFromTreasury(contractId, 100); check('wallet holds 100 (received like a deposit would)', (await balance(contractId)) === 100);

console.log('\n[2] set up recovery: add an offline backup key, authorised by the passkey');
const backup = sdk.Keypair.random();
const added = await page.evaluate((s, t) => window.demo.addRecoveryKey(s, t), backup.secret(), SAC); check('backup key added in its own token-scoped rule', added.ok, added.error ?? `${added.hash?.slice(0, 12)} rules=${added.ruleCount}`);
const recoveryRuleId = Number(added.ruleCount) - 1;

console.log('\n[3] normal transfer-out: the passkey sends 30 to a classic account');
const out1 = await page.evaluate((t, to, a) => window.demo.transferOut(t, to, a), SAC, dest.publicKey(), 30); check('passkey transfer-out succeeded', out1.ok, out1.error ?? out1.hash?.slice(0, 12));
await sleep(3000); check('classic account received 30', (await destBalance()) === 30, `balance ${await destBalance()}`); check('wallet now holds 70', (await balance(contractId)) === 70, `balance ${await balance(contractId)}`);

console.log('\n[4] DISASTER: the passkey is lost (authenticator removed, new device). Recover with the backup key only.');
await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
// no passkey, no browser: only the backup key. Build the transfer, authorise the wallet's auth entry with the Ed25519 signer, fee paid by a plain funded account.
const payer = sdk17.Keypair.random(); await fetch(`https://friendbot.stellar.org?addr=${payer.publicKey()}`); await sleep(5000);
const rpc17 = new sdk17.rpc.Server(RPC); const acc = await rpc17.getAccount(payer.publicKey());
const sac17 = new sdk17.Contract(SAC);
let tx = new sdk17.TransactionBuilder(acc, { fee: '100', networkPassphrase: PASS }).addOperation(sac17.call('transfer', new sdk17.Address(contractId).toScVal(), new sdk17.Address(dest.publicKey()).toScVal(), sdk17.nativeToScVal(BigInt(70 * 1e7), { type: 'i128' }))).setTimeout(60).build();
tx = await rpc17.prepareTransaction(tx);
const signer = kitMod.Ed25519Signer.fromSecret(backup.secret(), cfg.ed25519Verifier);
const op = tx.operations[0]; const auth = op.auth ?? [];
const signedAuth = []; const latest = (await rpc17.getLatestLedger()).sequence;
for (const e of auth) {
  const b64 = e.toXDR('base64');
  const cr = e.credentials; const inner = cr.address ?? cr.addressV2 ?? cr.addressWithDelegates;       // current networks emit V2 credentials (SDK 13 cannot even decode them)
  const who = inner ? sdk17.Address.fromScAddress(inner.address).toString() : null;
  if (who === contractId) {
    const signedB64 = await kitMod.signAuthEntryWithSigners(b64, [signer], { networkPassphrase: PASS, authDigestScheme: kitMod.KNOWN_AUTH_DIGEST_SCHEMES[cfg.wasmHash], contextRuleIds: [recoveryRuleId], expiration: latest + 200 });
    signedAuth.push(sdk17.xdr.SorobanAuthorizationEntry.fromXDR(signedB64, 'base64'));
  } else signedAuth.push(e);
}
const rebuilt = new sdk17.TransactionBuilder(await rpc17.getAccount(payer.publicKey()), { fee: '100', networkPassphrase: PASS }).addOperation(sdk17.Operation.invokeHostFunction({ func: op.func, auth: signedAuth })).setTimeout(60).build();
const prepared = await rpc17.prepareTransaction(rebuilt); prepared.sign(payer);
const sent = await rpc17.sendTransaction(prepared); console.log('  submitted', sent.status, sent.hash?.slice(0, 12));
let landed = false; for (let i = 0; i < 30 && !landed; i++) { await sleep(2000); const raw = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash: sent.hash } }) })).json(); landed = raw.result?.status === 'SUCCESS'; if (raw.result?.status === 'FAILED') break; }
check('recovery transfer landed with NO passkey', landed);
await sleep(2000); check('wallet emptied', (await balance(contractId)) === 0, `balance ${await balance(contractId)}`); check('classic account received everything (100)', (await destBalance()) === 100, `balance ${await destBalance()}`);
await b.close(); console.log('SUMMARY', results.filter(Boolean).length + '/' + results.length); process.exit(results.every(Boolean) ? 0 : 1);
