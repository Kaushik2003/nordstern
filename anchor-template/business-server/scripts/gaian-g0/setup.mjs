#!/usr/bin/env node
// One-time: a throwaway TESTNET payer (friendbot XLM, USDC trustline, USDC bought on the testnet DEX with that XLM) + a sandbox Gaian user with
// direct (synthetic) KYC, approved for VN as a PH national. State goes to the git-ignored gaian-g0-state.json. Testnet only; no faucet needed.
import fs from 'node:fs'; import { Asset, Keypair, Operation, TransactionBuilder, BASE_FEE } from '@stellar/stellar-sdk';
import { makeClient } from './hmac.mjs'; import { PASSPHRASE, server, USDC, loadState, saveState } from './testnet.mjs';
const envp = new URL('../../../../.env', import.meta.url); const env = {};
for (const l of fs.readFileSync(envp, 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0) env[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
const { call } = makeClient({ baseUrl: 'https://sandbox.gaian.network', apiKey: env.GAIAN_SANDBOX_API_KEY, secret: env.GAIAN_SANDBOX_SECRET_KEY });
const st = loadState(); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!st.secret) { const kp = Keypair.random(); st.wallet = kp.publicKey(); st.secret = kp.secret(); saveState(st); }
const kp = Keypair.fromSecret(st.secret);
// 1. XLM from friendbot (testnet)
try { await server.loadAccount(kp.publicKey()); } catch { const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`); console.log('friendbot', r.status); await sleep(3000); }
// 2. trustline + buy 40 testnet USDC on the testnet DEX with XLM (strict-receive path payment to self)
let acc = await server.loadAccount(kp.publicKey());
if (!acc.balances.some((b) => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)) {
  const t = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: PASSPHRASE }).addOperation(Operation.changeTrust({ asset: USDC })).setTimeout(60).build();
  t.sign(kp); await server.submitTransaction(t);
  acc = await server.loadAccount(kp.publicKey());
}
const usdc = () => Number(acc.balances.find((b) => b.asset_code === 'USDC')?.balance ?? 0);
if (usdc() < 40) {
  const t = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: PASSPHRASE }).addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '600', destination: kp.publicKey(), destAsset: USDC, destAmount: '40' })).setTimeout(60).build();
  t.sign(kp); await server.submitTransaction(t); acc = await server.loadAccount(kp.publicKey());
}
console.log('payer', st.wallet, 'USDC', usdc(), 'XLM', acc.balances.find((b) => b.asset_type === 'native').balance);
// 3. Gaian sandbox user + wallet + direct KYC (synthetic data)
if (!st.userId) {
  st.userId = (await call('POST', '/api/v2/users')).json.data.userId; saveState(st);
  console.log('wallet', (await call('POST', `/api/v2/users/${st.userId}/wallets`, { body: { address: st.wallet, chain: 'stellar' } })).status);
  const k = await call('POST', `/api/v2/users/${st.userId}/kyc`, { body: { email: `sandbox+${st.userId.slice(0, 8)}@example.com`, firstName: 'Sandbox', lastName: 'Tester', dateOfBirth: '1990-01-01', nationality: 'PH', type: 'PASSPORT', nationalId: 'SBX' + st.userId.replace(/-/g, '').slice(0, 8).toUpperCase(), expiryDate: '2032-01-01', addressLine1: '1 Test Street', city: 'Test City', countryOfResidence: 'PH', occupation: 'OCC1' } });
  console.log('kyc', k.json?.data?.kycStatus ?? k.status);
}
saveState(st); console.log('state saved (git-ignored):', st.userId);
