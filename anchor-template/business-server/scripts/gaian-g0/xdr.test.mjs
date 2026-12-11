import test from 'node:test'; import assert from 'node:assert/strict';
import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { analyseXdr } from './xdr.mjs';
const dep = Keypair.random().publicKey(), src = Keypair.random().publicKey();
const mk = (o = {}) => new TransactionBuilder(new Account(src, '5'), { fee: '100', networkPassphrase: o.pass ?? Networks.PUBLIC, timebounds: { minTime: 0, maxTime: 2_000_000_000 } })
  .addOperation(Operation.payment({ destination: dep, asset: new Asset('USDC', o.issuer ?? 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'), amount: o.amount ?? '1.5' })).addMemo(Memo.text(o.memo ?? 'ORD123')).build().toXDR();
const exp = { depositAddress: dep, memo: 'ORD123', settlementAmount: '1.5', expiresAt: '2033-05-18T03:33:20Z' };
test('a faithful order passes every check and reports the network from the issuer', () => {
  const r = analyseXdr(mk(), exp); assert.deepEqual(r.networkFromIssuer, ['mainnet']); assert.ok(Object.values(r.checks).slice(0, 4).every((v) => v === true)); assert.equal(r.checks.unsigned, true);
});
test('testnet issuer is recognised', () => { assert.deepEqual(analyseXdr(mk({ issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', pass: Networks.TESTNET }), exp).networkFromIssuer, ['testnet']); });
test('wrong destination / memo / amount are flagged', () => {
  assert.equal(analyseXdr(mk(), { ...exp, depositAddress: Keypair.random().publicKey() }).checks.destinationIsDepositAddress, false);
  assert.equal(analyseXdr(mk({ memo: 'OTHER' }), exp).checks.memoIsTextAndMatches, false);
  assert.equal(analyseXdr(mk({ amount: '9' }), exp).checks.amountMatchesSettlement, false);
});
test('garbage never throws', () => { assert.deepEqual(analyseXdr('AAAA', exp).parsedAs, []); });
