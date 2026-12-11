import { Account, Asset, Keypair, Memo, Operation, TransactionBuilder, FeeBumpTransaction } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { InvalidResponseError, PaymentFailedError } from '../src/index.js';
import { buildMemo, buildPaymentTx, buildTrustlineTx, verifyPaymentTx, verifySigned, verifyTrustlineTx, type PaymentSpec } from '../src/payments.js';
import { ISSUER, OTHER_ISSUER, USDC } from './_fixtures.js';
import { TESTNET } from './_sep10.js';

const user = Keypair.random();
const dest = Keypair.random().publicKey();
const NOW = 1_800_000_000;
const spec: PaymentSpec = {
  source: user.publicKey(), sequence: '500', destination: dest, asset: USDC, amount: '10', memo: { type: 'id', value: '12345' },
  networkPassphrase: TESTNET, baseFeeStroops: 100, nowSec: NOW,
};

/** Hand-build a transaction with arbitrary deviations from `spec` (what a buggy builder or hostile library could emit). */
function craft(o: { source?: string; seq?: string; dest?: string; code?: string; issuer?: string | null; amount?: string; memo?: Memo; fee?: string; maxTime?: number; minTime?: number; ops?: 'two' | 'bump' | 'none'; opSource?: string } = {}) {
  const b = new TransactionBuilder(new Account(o.source ?? spec.source, o.seq ?? '500'), {
    fee: o.fee ?? '100', networkPassphrase: TESTNET, memo: o.memo ?? Memo.id('12345'),
    timebounds: { minTime: o.minTime ?? 0, maxTime: o.maxTime ?? NOW + 300 },
  });
  const asset = o.issuer === null ? Asset.native() : new Asset(o.code ?? 'USDC', o.issuer ?? ISSUER);
  const pay = () => Operation.payment({ destination: o.dest ?? dest, asset, amount: o.amount ?? '10', ...(o.opSource ? { source: o.opSource } : {}) });
  if (o.ops === 'bump') b.addOperation(Operation.bumpSequence({ bumpTo: '1' }));
  else if (o.ops !== 'none') b.addOperation(pay());
  if (o.ops === 'two') b.addOperation(pay());
  return b.build();
}

describe('verifyPaymentTx — the independent re-check of what a wallet is about to sign', () => {
  it('accepts the transaction the SDK builds, and a crafted equivalent', () => {
    expect(() => verifyPaymentTx(buildPaymentTx(spec).toXDR(), spec)).not.toThrow();
    expect(() => verifyPaymentTx(craft().toXDR(), spec)).not.toThrow();
  });
  it.each([
    ['source account', { source: Keypair.random().publicKey(), seq: '500' }],
    ['destination', { dest: Keypair.random().publicKey() }],
    ['asset code', { code: 'USDX' }],
    ['asset issuer', { issuer: OTHER_ISSUER }],
    ['native instead of the asset', { issuer: null }],
    ['amount', { amount: '10.0000001' }],
    ['amount (much larger)', { amount: '1000' }],
    ['memo type', { memo: Memo.text('12345') }],
    ['memo value', { memo: Memo.id('12346') }],
    ['missing memo', { memo: Memo.none() }],
    ['fee (higher)', { fee: '5000' }],
    ['fee (lower)', { fee: '99' }],
    ['expiry too far', { maxTime: NOW + 86_400 }],
    ['no expiry', { maxTime: 0 }],
    ['not-before in the future', { minTime: NOW + 10 }],
    ['sequence number', { seq: '600' }],
    ['a second payment', { ops: 'two' as const }],
    ['wrong operation type', { ops: 'bump' as const }],
    ['no operations is impossible, but a different op source is not allowed', { opSource: Keypair.random().publicKey() }],
  ])('refuses a wrong %s', (_n, o) => {
    expect(() => verifyPaymentTx(craft(o as never).toXDR(), spec)).toThrow(PaymentFailedError);
  });
  it('refuses garbage and fee-bump envelopes', () => {
    expect(() => verifyPaymentTx('not-xdr', spec)).toThrow(PaymentFailedError);
    const inner = craft(); inner.sign(user);
    const bump = TransactionBuilder.buildFeeBumpTransaction(Keypair.random(), '200', inner, TESTNET);
    expect(bump).toBeInstanceOf(FeeBumpTransaction);
    expect(() => verifyPaymentTx(bump.toXDR(), spec)).toThrow(PaymentFailedError);
  });
  it('checks text and hash memos by VALUE, across the XDR round trip', () => {
    const text: PaymentSpec = { ...spec, memo: { type: 'text', value: 'order-77' } };
    expect(() => verifyPaymentTx(buildPaymentTx(text).toXDR(), text)).not.toThrow();
    expect(() => verifyPaymentTx(craft({ memo: Memo.text('order-78') }).toXDR(), text)).toThrow(PaymentFailedError);
    const hash: PaymentSpec = { ...spec, memo: { type: 'hash', value: Buffer.alloc(32, 9).toString('base64') } };
    expect(() => verifyPaymentTx(buildPaymentTx(hash).toXDR(), hash)).not.toThrow();
    expect(() => verifyPaymentTx(craft({ memo: Memo.hash(Buffer.alloc(32, 8).toString('hex')) }).toXDR(), hash)).toThrow(PaymentFailedError);
  });
});

describe('verifySigned — what comes back from the wallet', () => {
  const original = buildPaymentTx(spec);
  it('accepts the original signed by the paying account', () => {
    const t = buildPaymentTx(spec); t.sign(user);
    expect(verifySigned(original, t.toXDR(), spec.source, TESTNET)).toBe(t.toXDR());
  });
  it('refuses: unsigned, wrong signer, different tx, garbage, non-string', () => {
    const wrongSigner = buildPaymentTx(spec); wrongSigner.sign(Keypair.random());
    const other = craft({ amount: '11' }); other.sign(user);
    for (const bad of [original.toXDR(), wrongSigner.toXDR(), other.toXDR(), 'junk', 42, undefined, null]) {
      expect(() => verifySigned(original, bad, spec.source, TESTNET)).toThrow(PaymentFailedError);
    }
  });
  it('a tx signed against another network has another hash and is refused', () => {
    const wrongNet = new TransactionBuilder(new Account(spec.source, '500'), { fee: '100', networkPassphrase: 'Public Global Stellar Network ; September 2015', memo: Memo.id('12345'), timebounds: { minTime: 0, maxTime: NOW + 300 } })
      .addOperation(Operation.payment({ destination: dest, asset: new Asset('USDC', ISSUER), amount: '10' })).build();
    wrongNet.sign(user);
    expect(() => verifySigned(original, wrongNet.toXDR(), spec.source, TESTNET)).toThrow(PaymentFailedError);
  });
});

describe('buildMemo — anchor-supplied memos are validated strictly', () => {
  it('accepts the three types', () => {
    expect(buildMemo({ type: 'id', value: '18446744073709551615' }).type).toBe('id');
    expect(buildMemo({ type: 'text', value: 'a'.repeat(28) }).type).toBe('text');
    expect(buildMemo({ type: 'hash', value: Buffer.alloc(32, 1).toString('base64') }).type).toBe('hash');
  });
  it.each([
    { type: 'id', value: '' }, { type: 'id', value: '-1' }, { type: 'id', value: '1.5' }, { type: 'id', value: '18446744073709551616' },
    { type: 'text', value: 'a'.repeat(29) }, { type: 'hash', value: 'AAAA' }, { type: 'hash', value: '' },
    { type: 'bogus', value: '1' },
  ])('refuses %j', (m) => { expect(() => buildMemo(m as never)).toThrow(InvalidResponseError); });
});

describe('verifyTrustlineTx', () => {
  const t = { source: user.publicKey(), sequence: '500', asset: USDC, networkPassphrase: TESTNET, baseFeeStroops: 100, nowSec: NOW };
  const mk = (o: { asset?: Asset; limit?: string; extra?: boolean; memo?: Memo; fee?: string; source?: string } = {}) => {
    const b = new TransactionBuilder(new Account(o.source ?? t.source, '500'), { fee: o.fee ?? '100', networkPassphrase: TESTNET, memo: o.memo ?? Memo.none(), timebounds: { minTime: 0, maxTime: NOW + 300 } })
      .addOperation(Operation.changeTrust({ asset: o.asset ?? new Asset('USDC', ISSUER), ...(o.limit ? { limit: o.limit } : {}) }));
    if (o.extra) b.addOperation(Operation.payment({ destination: dest, asset: Asset.native(), amount: '1000' }));
    return b.build();
  };
  it('accepts the built one and refuses each deviation (incl. removing the trustline via limit 0)', () => {
    expect(() => verifyTrustlineTx(buildTrustlineTx(t).toXDR(), t)).not.toThrow();
    for (const bad of [mk({ asset: new Asset('USDC', OTHER_ISSUER) }), mk({ asset: new Asset('EURX', ISSUER) }), mk({ limit: '0' }), mk({ extra: true }), mk({ memo: Memo.text('x') }), mk({ fee: '9999' }), mk({ source: Keypair.random().publicKey() })]) {
      expect(() => verifyTrustlineTx(bad.toXDR(), t)).toThrow(PaymentFailedError);
    }
  });
});
