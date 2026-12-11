import test from 'node:test'; import assert from 'node:assert/strict';
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { assertSubmittable, TESTNET_USDC_ISSUER, PASSPHRASE, HORIZON } from './testnet.mjs';
const src = Keypair.random().publicKey(), dst = Keypair.random().publicKey();
const mk = (o = {}) => new TransactionBuilder(new Account(o.source ?? src, '1'), { fee: '100', networkPassphrase: PASSPHRASE }).addOperation(Operation.payment({ destination: o.dst ?? dst, asset: o.asset ?? new Asset('USDC', TESTNET_USDC_ISSUER), amount: o.amount ?? '2' })).setTimeout(0).build();
const ok = { source: src, destination: dst };
test('network constants are testnet', () => { assert.equal(PASSPHRASE, Networks.TESTNET); assert.match(HORIZON, /horizon-testnet/); });
test('a faithful testnet payment passes', () => { assert.equal(assertSubmittable(mk(), ok).amount, '2.0000000'); });
test('mainnet issuer, native asset, wrong destination/source, too much, and extra operations are all refused', () => {
  assert.throws(() => assertSubmittable(mk({ asset: new Asset('USDC', 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN') }), ok), /TESTNET USDC/);
  assert.throws(() => assertSubmittable(mk({ asset: Asset.native() }), ok), /TESTNET USDC/);
  assert.throws(() => assertSubmittable(mk({ dst: Keypair.random().publicKey() }), ok), /deposit address/);
  assert.throws(() => assertSubmittable(mk({ source: Keypair.random().publicKey() }), ok), /throwaway/);
  assert.throws(() => assertSubmittable(mk({ amount: '5.0000001' }), ok), /outside/);
  const two = new TransactionBuilder(new Account(src, '1'), { fee: '100', networkPassphrase: PASSPHRASE }).addOperation(Operation.payment({ destination: dst, asset: new Asset('USDC', TESTNET_USDC_ISSUER), amount: '1' })).addOperation(Operation.payment({ destination: dst, asset: new Asset('USDC', TESTNET_USDC_ISSUER), amount: '1' })).setTimeout(0).build();
  assert.throws(() => assertSubmittable(two, ok), /exactly one/);
});
