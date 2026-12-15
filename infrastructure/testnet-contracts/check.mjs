#!/usr/bin/env node
// Verifies that every contract the passkey / SEP-45 stack needs still exists on the configured network.
// Usage: node check.mjs   (needs @stellar/stellar-sdk; run it from a directory where that resolves, e.g. packages/sdk)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const cwdReq = createRequire(process.cwd() + '/package.json');
const { rpc, xdr, Address } = cwdReq('@stellar/stellar-sdk');
const cfg = JSON.parse(readFileSync(new URL('./contracts.json', import.meta.url), 'utf8'));
const server = new rpc.Server(cfg.rpcUrl);
let bad = 0;
const report = (ok, what, extra = '') => { if (!ok) bad++; console.log(`${ok ? 'OK     ' : 'MISSING'} ${what} ${extra}`); };

for (const [name, hash] of Object.entries(cfg.wasm)) {
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') }));
  const r = await server.getLedgerEntries(key);
  report(r.entries.length > 0, `wasm ${name}`, hash.slice(0, 12) + '…');
}
for (const [name, id] of Object.entries(cfg.instances)) {
  const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(id).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent(),
  }));
  const r = await server.getLedgerEntries(key);
  report(r.entries.length > 0, `contract ${name}`, id);
}
console.log(bad ? `\n${bad} item(s) missing: see infrastructure/testnet-contracts/README.md to redeploy.` : '\nAll required testnet contracts are present.');
process.exit(bad ? 1 : 0);
