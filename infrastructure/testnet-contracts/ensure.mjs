#!/usr/bin/env node
// Idempotently (re)deploy the passkey / SEP-45 contract set on TESTNET from the vendored, hash-verified WASM files.
//   node ensure.mjs            # redeploys only what is missing; updates contracts.json
//   node ensure.mjs --out f    # write the (possibly updated) manifest to f instead
//   node ensure.mjs --manifest m.json --out o.json   # read a different manifest (wasm paths stay relative to this folder)
// Needs @stellar/stellar-sdk resolvable from the cwd (run from packages/sdk). Key: DEPLOYER_SECRET, else a throwaway key funded
// by Friendbot (testnet only). Refuses to run against anything but the testnet passphrase.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const { Keypair, Networks, TransactionBuilder, Operation, Address, rpc, xdr, hash, StrKey } = createRequire(process.cwd() + '/package.json')('@stellar/stellar-sdk');
const inIdx = process.argv.indexOf('--manifest');
const manifestUrl = inIdx > 0 ? new URL(process.argv[inIdx + 1], 'file://' + process.cwd() + '/') : new URL('./contracts.json', import.meta.url);
const outIdx = process.argv.indexOf('--out'); const outFile = outIdx > 0 ? process.argv[outIdx + 1] : null;
const m = JSON.parse(readFileSync(manifestUrl, 'utf8'));
if (m.network !== 'testnet') throw new Error('testnet only');
const PASS = Networks.TESTNET; const server = new rpc.Server(m.rpcUrl); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rawStatus = async (h) => (await (await fetch(m.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash: h } }) })).json()).result?.status;

// 1. the vendored files must be exactly the audited/published builds
const wasm = {};
for (const [name, f] of Object.entries(m.wasmFiles)) {
  const bytes = readFileSync(new URL(f.file, new URL('./', import.meta.url))); const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== f.sha256) throw new Error(`${f.file}: sha256 ${sha} != manifest ${f.sha256}. Refusing to deploy an unverified build.`);
  wasm[name] = { bytes, sha };
}
const key = process.env.DEPLOYER_SECRET ? Keypair.fromSecret(process.env.DEPLOYER_SECRET) : Keypair.random();
if (!process.env.DEPLOYER_SECRET) { const r = await fetch(`https://friendbot.stellar.org?addr=${key.publicKey()}`); if (!r.ok) throw new Error('friendbot failed'); await sleep(4000); console.log('using a throwaway Friendbot-funded deployer', key.publicKey()); }

async function submit(op) {
  const acc = await server.getAccount(key.publicKey());
  let tx = new TransactionBuilder(acc, { fee: '100', networkPassphrase: PASS }).addOperation(op).setTimeout(60).build();
  tx = await server.prepareTransaction(tx); tx.sign(key);
  const sent = await server.sendTransaction(tx); if (sent.status === 'ERROR') throw new Error('submit rejected');
  for (let i = 0; i < 30; i++) { await sleep(2000); const s = await rawStatus(sent.hash); if (s === 'SUCCESS') return sent.hash; if (s === 'FAILED') throw new Error(`transaction ${sent.hash} failed`); }
  throw new Error('timed out waiting for confirmation');
}
const codeExists = async (shaHex) => (await server.getLedgerEntries(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(shaHex, 'hex') })))).entries.length > 0;
const instanceExists = async (id) => (await server.getLedgerEntries(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(id).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent() })))).entries.length > 0;

let changed = false;
for (const [name, w] of Object.entries(wasm)) {
  if (await codeExists(w.sha)) { console.log(`wasm ${name}: present`); }
  else { await submit(Operation.uploadContractWasm({ wasm: w.bytes })); console.log(`wasm ${name}: uploaded ${w.sha.slice(0, 12)}…`); }
}
for (const name of Object.keys(m.singletons)) {
  const id = m.instances[name];
  if (id && (await instanceExists(id))) { console.log(`contract ${name}: present ${id}`); continue; }
  const before = await server.getAccount(key.publicKey());
  const salt = hash(Buffer.from(`nordstern:${name}:${Date.now()}`));
  const needsAdmin = (m.constructorAdmin ?? []).includes(name);   // web_auth has __constructor(admin): the admin can upgrade the verifier
  const op = Operation.createCustomContract({ address: new Address(key.publicKey()), wasmHash: Buffer.from(wasm[name].sha, 'hex'), salt, ...(needsAdmin ? { constructorArgs: [new Address(key.publicKey()).toScVal()] } : {}) });
  if (needsAdmin) console.log(`  note: ${name} admin = ${key.publicKey()} (it can upgrade this verifier: use a controlled key, never a throwaway, outside testnet demos)`);
  await submit(op);
  const pre = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({ networkId: hash(Buffer.from(PASS)), contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(key.publicKey()).toScAddress(), salt })) }));
  const newId = StrKey.encodeContract(hash(pre.toXDR())); void before;
  if (!(await instanceExists(newId))) throw new Error(`deployed ${name} but ${newId} is not visible`);
  m.instances[name] = newId; changed = true; console.log(`contract ${name}: DEPLOYED ${newId}`);
}
if (changed) { writeFileSync(outFile ?? manifestUrl, JSON.stringify(m, null, 2) + '\n'); console.log(`manifest updated${outFile ? ` → ${outFile}` : ''}. Re-run check.mjs, then update SEP45_WEB_AUTH_CONTRACT_ID and the frontends' verifier addresses.`); }
else console.log('nothing to do: everything present.');
