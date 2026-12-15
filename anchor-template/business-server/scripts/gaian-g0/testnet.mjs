// TESTNET-ONLY guard + helpers for the payment spike. Hard-wired: this module cannot talk to mainnet.
import fs from 'node:fs'; import { Horizon, Networks, Keypair, Asset, Operation, TransactionBuilder, Memo, BASE_FEE } from '@stellar/stellar-sdk';

export const PASSPHRASE = Networks.TESTNET;
export const HORIZON = 'https://horizon-testnet.stellar.org';
export const TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const USDC = new Asset('USDC', TESTNET_USDC_ISSUER);
export const MAX_TEST_USDC = 5;                                      // a single payment above this is refused
export const server = new Horizon.Server(HORIZON);

export const STATE_FILE = new URL('./gaian-g0-state.json', import.meta.url);           // git-ignored (throwaway testnet wallet + sandbox ids)
export const loadState = () => (fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {});
export const saveState = (s) => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), { mode: 0o600 });

/** Throws unless `tx` is a single testnet-USDC payment from `source` to `destination` of at most MAX_TEST_USDC. Pure, testable. */
export function assertSubmittable(tx, { source, destination, max = MAX_TEST_USDC }) {
  const why = [];
  if (tx.source !== source) why.push('source is not the throwaway wallet');
  if (tx.operations.length !== 1) why.push('not exactly one operation');
  const op = tx.operations[0];
  if (op?.type !== 'payment') why.push('operation is not a payment');
  else {
    if (op.asset.isNative() || op.asset.code !== 'USDC' || op.asset.issuer !== TESTNET_USDC_ISSUER) why.push('asset is not the TESTNET USDC issuer');
    if (op.destination !== destination) why.push('destination is not the order deposit address');
    if (!(Number(op.amount) > 0 && Number(op.amount) <= max)) why.push(`amount ${op.amount} outside (0, ${max}]`);
    if (op.source && op.source !== source) why.push('operation source differs');
  }
  if (why.length) throw new Error('REFUSING to submit: ' + why.join('; '));
  return op;
}

/** Sign with the throwaway key and submit to TESTNET Horizon after the guard passes; prints the confirmation line first. */
export async function submitTestnet(tx, kp, expect, label = '') {
  const op = assertSubmittable(tx, expect);
  console.log(`   SUBMIT ${label}  NETWORK=testnet(${PASSPHRASE})  ISSUER=${op.asset.issuer.slice(0, 8)}…  DEST=${op.destination.slice(0, 8)}…  AMOUNT=${op.amount} USDC  MEMO=${tx.memo?.value ? String(tx.memo.value) : '-'}`);
  tx.sign(kp);
  return server.submitTransaction(tx);
}

/** Build an alternative payment (wrong memo / short amount / no time bounds) to the same deposit address. */
export async function buildPayment({ kp, destination, amount, memo, timebounds = false }) {
  const acc = await server.loadAccount(kp.publicKey());
  const b = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: PASSPHRASE });
  b.addOperation(Operation.payment({ destination, asset: USDC, amount }));
  if (memo) b.addMemo(Memo.text(memo));
  b.setTimeout(timebounds ? 60 : 0);
  return b.build();
}
