import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder, FeeBumpTransaction } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { TESTNET_USDC_ISSUER } from '../qrpay/config.js';
import { TxValidationError, confirmOnChain, hashOfXdr, toStroops, validateSignedTx, validateUnsignedOrderTx, type HorizonLike, type OrderTerms, type ValidationContext } from '../qrpay/txValidator.js';

// The provider-built XDR is HOSTILE INPUT: every rule is exercised with a malicious variant.
const NOW = Date.parse('2026-12-12T10:00:00Z'); const payer = Keypair.random(); const deposit = Keypair.random().publicKey(); const PASS = Networks.TESTNET;
const terms: OrderTerms = { depositAddress: deposit, memo: 'abc123def456', settlementAmount: '2.1313699', expiresAt: new Date(NOW + 170_000).toISOString() };
const ctx = (o: Partial<ValidationContext> = {}): ValidationContext => ({ networkPassphrase: PASS, usdcIssuer: TESTNET_USDC_ISSUER, payer: payer.publicKey(), nowMs: NOW, minRemainingSec: 45, maxFeeStroops: 10_000, maxPaymentUsdc: 25, ...o });
interface Mk { source?: string; dest?: string; asset?: Asset; amount?: string; memo?: Memo; fee?: string; maxTime?: number | null; minTime?: number; pass?: string; ops?: number; opSource?: string; sign?: Keypair | null; extraSign?: boolean; op?: 'payment' | 'manage' }
function mk(o: Mk = {}) {
  const b = new TransactionBuilder(new Account(o.source ?? payer.publicKey(), '100'), { fee: o.fee ?? '100', networkPassphrase: o.pass ?? PASS,
    ...(o.maxTime === null ? {} : { timebounds: { minTime: o.minTime ?? 0, maxTime: o.maxTime ?? Math.floor((NOW + 170_000) / 1000) } }) });
  for (let i = 0; i < (o.ops ?? 1); i++) b.addOperation(o.op === 'manage' ? Operation.manageData({ name: 'x', value: 'y' }) : Operation.payment({ destination: o.dest ?? deposit, asset: o.asset ?? new Asset('USDC', TESTNET_USDC_ISSUER), amount: o.amount ?? '2.1313699', ...(o.opSource ? { source: o.opSource } : {}) }));
  b.addMemo(o.memo ?? Memo.text('abc123def456')); const tx = b.build(); if (o.sign) tx.sign(o.sign); return tx;
}
const code = (f: () => unknown) => { try { f(); return 'NO_ERROR'; } catch (e) { return e instanceof TxValidationError ? e.code : `OTHER:${(e as Error).message}`; } };
const unsigned = (o: Mk = {}, c = ctx(), t = terms) => validateUnsignedOrderTx(mk(o).toXDR(), t, c);

describe('unsigned order transaction', () => {
  it('a faithful order passes and reports the amount in stroops and the time left', () => {
    const v = unsigned(); expect(v.amountStroops).toBe(21313699n); expect(v.remainingSec).toBeGreaterThan(160); expect(v.destination).toBe(deposit);
  });
  it.each<[string, Mk, string]>([
    ['source is not the payer', { source: Keypair.random().publicKey() }, 'source'],
    ['two operations', { ops: 2 }, 'operations'],
    ['not a payment', { op: 'manage' }, 'operations'],
    ['operation source override', { opSource: Keypair.random().publicKey() }, 'source'],
    ['native XLM', { asset: Asset.native() }, 'asset'],
    ['wrong asset code', { asset: new Asset('EURC', TESTNET_USDC_ISSUER) }, 'asset'],
    ['MAINNET USDC issuer', { asset: new Asset('USDC', 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN') }, 'asset'],
    ['attacker destination', { dest: Keypair.random().publicKey() }, 'destination'],
    ['one stroop too much', { amount: '2.1313700' }, 'amount'],
    ['one stroop too little', { amount: '2.1313698' }, 'amount'],
    ['no memo', { memo: Memo.none() }, 'memo'],
    ['memo id', { memo: Memo.id('123') }, 'memo'],
    ['memo hash', { memo: Memo.hash('a'.repeat(64)) }, 'memo'],
    ['a different text memo', { memo: Memo.text('abc123def457') }, 'memo'],
    ['the memo with trailing whitespace', { memo: Memo.text('abc123def456 ') }, 'memo'],
    ['fee above the cap', { fee: '10001' }, 'fee'],
    ['maxTime 0 (unbounded)', { maxTime: 0 }, 'timebounds'],
    ['maxTime later than the provider expiry', { maxTime: Math.floor((NOW + 400_000) / 1000) }, 'timebounds'],
    ['minTime in the future', { minTime: Math.floor(NOW / 1000) + 600 }, 'timebounds'],
    ['already expired', { maxTime: Math.floor((NOW - 1000) / 1000) }, 'expired'],
    ['not enough time left to sign', { maxTime: Math.floor((NOW + 30_000) / 1000) }, 'insufficient_time'],
    ['already signed', { sign: Keypair.random() }, 'unsigned_expected'],
  ])('refuses %s', (_n, o, want) => {
    expect(code(() => unsigned(o))).toBe(want);
  });
  it('the network is bound by the transaction hash: the same envelope hashes differently on mainnet, so a signature never carries across networks', () => {
    const x = mk({ pass: Networks.PUBLIC }).toXDR(); expect(hashOfXdr(x, Networks.PUBLIC)).not.toBe(hashOfXdr(x, PASS));
  });
  it('refuses garbage, a fee-bump envelope, and an amount in an exotic format', () => {
    expect(code(() => validateUnsignedOrderTx('AAAA', terms, ctx()))).toBe('unparseable');
    const inner = mk({ sign: payer }); const fb = TransactionBuilder.buildFeeBumpTransaction(Keypair.random(), '200', inner, PASS); expect(fb instanceof FeeBumpTransaction).toBe(true);
    expect(code(() => validateUnsignedOrderTx(fb.toXDR(), terms, ctx()))).toBe('fee_bump');
    for (const a of ['1e3', '-1', '2.12345678', '', ' ', '0x10', '2,5']) expect(code(() => toStroops(a)), a).toBe('amount');
    expect(code(() => unsigned({}, ctx(), { ...terms, settlementAmount: '2.13136990' }))).toBe('amount');
  });
  it('enforces the payment cap, the pinned deposit allowlist, and the provider expiry (not a constant)', () => {
    expect(code(() => unsigned({ amount: '30' }, ctx(), { ...terms, settlementAmount: '30' }))).toBe('amount_cap');
    expect(code(() => unsigned({}, ctx({ depositAllowlist: [Keypair.random().publicKey()] })))).toBe('destination_not_pinned');
    expect(code(() => unsigned({}, ctx({ depositAllowlist: [deposit] })))).toBe('NO_ERROR');
    const short = { ...terms, expiresAt: new Date(NOW + 20_000).toISOString() };
    expect(code(() => unsigned({ maxTime: Math.floor((NOW + 20_000) / 1000) }, ctx(), short))).toBe('insufficient_time');
    expect(code(() => unsigned({}, ctx({ minRemainingSec: 5 })))).toBe('NO_ERROR');
    expect(code(() => unsigned({}, ctx(), { ...terms, expiresAt: 'garbage' }))).toBe('expired');
  });
});

describe('signed transaction (re-validated immediately before submission)', () => {
  const offered = mk(); const hash = offered.hash().toString('hex');
  it('accepts the same transaction signed by the payer', () => { const t = mk({ sign: payer }); expect(validateSignedTx(t.toXDR(), terms, ctx({ minRemainingSec: 10 }), hash).hash).toBe(hash); });
  it('refuses unsigned, wrong-signer, and tampered-after-offer transactions', () => {
    expect(code(() => validateSignedTx(mk().toXDR(), terms, ctx(), hash))).toBe('signature');
    expect(code(() => validateSignedTx(mk({ sign: Keypair.random() }).toXDR(), terms, ctx(), hash))).toBe('signature');
    expect(code(() => validateSignedTx(mk({ sign: payer, amount: '2.1313698' }).toXDR(), terms, ctx(), hash))).toBe('amount');
    expect(code(() => validateSignedTx(mk({ sign: payer, dest: Keypair.random().publicKey() }).toXDR(), terms, ctx(), hash))).toBe('destination');
    expect(code(() => validateSignedTx(mk({ sign: payer, fee: '5000' }).toXDR(), terms, ctx(), hash))).toBe('hash');   // same content rules pass, but it is not the offered transaction
  });
  it('refuses a signed transaction whose time is almost up', () => { expect(code(() => validateSignedTx(mk({ sign: payer }).toXDR(), terms, ctx({ minRemainingSec: 10, nowMs: NOW + 165_000 }), hash))).toBe('insufficient_time'); });
});

describe('ledger confirmation (before the provider is ever asked to verify)', () => {
  const okTx = { successful: true, source_account: payer.publicKey(), memo_type: 'text', memo: terms.memo, ledger: 77, created_at: new Date(NOW + 60_000).toISOString() };
  const okOp = { type: 'payment', asset_code: 'USDC', asset_issuer: TESTNET_USDC_ISSUER, asset_type: 'credit_alphanum4', to: deposit, from: payer.publicKey(), amount: '2.1313699' };
  const h = (tx: any, ops: any[]): HorizonLike => ({ getTransaction: async () => tx, getOperations: async () => ops, submit: async () => ({ hash: 'x', ledger: 1 }) });
  const run = (tx: any, ops: any[]) => confirmOnChain('hash', terms, ctx(), h(tx, ops));
  it('ok / not found / failed', async () => {
    expect((await run(okTx, [okOp])).kind).toBe('ok'); expect((await run(null, [])).kind).toBe('not_found'); expect((await run({ ...okTx, successful: false }, [okOp])).kind).toBe('failed_tx');
  });
  it.each<[string, any, any[]]>([
    ['another source', { ...okTx, source_account: Keypair.random().publicKey() }, [okOp]], ['wrong memo', { ...okTx, memo: 'zzz' }, [okOp]], ['memo type id', { ...okTx, memo_type: 'id' }, [okOp]],
    ['two operations', okTx, [okOp, okOp]], ['wrong destination', okTx, [{ ...okOp, to: Keypair.random().publicKey() }]], ['wrong amount', okTx, [{ ...okOp, amount: '2.1313698' }]],
    ['wrong issuer', okTx, [{ ...okOp, asset_issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN' }]], ['native', okTx, [{ ...okOp, asset_type: 'native' }]],
    ['not a payment', okTx, [{ ...okOp, type: 'manage_data' }]],
  ])('a successful transaction with %s is a MISMATCH (never verified)', async (_n, tx, ops) => { expect((await run(tx, ops)).kind).toBe('mismatch'); });
  it('a payment that landed after the provider expiry is "late", not ok', async () => { expect((await run({ ...okTx, created_at: new Date(NOW + 400_000).toISOString() }, [okOp])).kind).toBe('late'); });
});
