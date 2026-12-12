// A fresh throwaway TESTNET payer for the browser e2e: friendbot XLM, USDC trustline, testnet USDC bought on the testnet DEX. Key goes to a git-ignored state file.
import fs from 'node:fs'; import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder, BASE_FEE } from '@stellar/stellar-sdk';
const PASS = Networks.TESTNET; const server = new Horizon.Server('https://horizon-testnet.stellar.org'); const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const file = process.env.E2E_STATE ?? new URL('../.demo/qrpay-e2e-state.json', import.meta.url); const kp = Keypair.random(); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
console.log('friendbot', (await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`)).status); await sleep(3000);
let acc = await server.loadAccount(kp.publicKey());
let t = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: PASS }).addOperation(Operation.changeTrust({ asset: USDC })).setTimeout(60).build(); t.sign(kp); await server.submitTransaction(t);
acc = await server.loadAccount(kp.publicKey());
t = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: PASS }).addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '400', destination: kp.publicKey(), destAsset: USDC, destAmount: '20' })).setTimeout(60).build(); t.sign(kp); await server.submitTransaction(t);
fs.writeFileSync(file, JSON.stringify({ wallet: kp.publicKey(), secret: kp.secret() }), { mode: 0o600 }); console.log('payer', kp.publicKey(), 'funded with 20 testnet USDC');
