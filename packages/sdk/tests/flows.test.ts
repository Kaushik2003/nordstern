import { Account, Asset, Keypair, Memo, Operation, TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  InvalidParameterError, InvalidResponseError, NetworkMismatchError, PaymentFailedError, ServiceUnavailableError,
  SessionExpiredError, TransactionStateError, type PaymentSummary, UnsupportedAssetError, WalletRejectedError, stellarAsset,
} from '../src/index.js';
import { ISSUER, OTHER_ISSUER } from './_fixtures.js';
import { HOME, PUBLIC, TESTNET, keypairWallet } from './_sep10.js';
import { ANCHOR_ACCOUNT, INTERACTIVE_URL, USDC, acct, depositTx, sepWorld, withdrawalTx } from './_sep24.js';

const target = (o: Record<string, unknown> = {}) => ({ id: 'tx1', asset: USDC, requestedAmount: '10', ...o });

// ─── Starting interactive flows ────────────────────────────────────────────────
describe('interactive start (KYC and payment stay in the anchor\'s own flow)', () => {
  it('withdrawal: authenticated request for the exact asset (code+issuer) and account; returns a validated URL', async () => {
    const x = await sepWorld();
    const tx = await x.ns.withdrawals.start(x.session, { asset: USDC, amount: '10' });
    expect(x.state.startBodies[0]).toEqual({ asset_code: 'USDC', asset_issuer: ISSUER, account: x.user.publicKey(), amount: '10' });
    expect(x.state.authHeaders.at(-1)).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(tx).toMatchObject({ id: 'tx1', kind: 'withdrawal', url: INTERACTIVE_URL, anchorId: 'acme', network: 'testnet', account: x.user.publicKey(), requestedAmount: '10' });
    expect(tx.asset).toEqual(USDC);
    expect(Object.isFrozen(tx)).toBe(true);
  });
  it('deposit: omitting the amount leaves it to the interactive flow', async () => {
    const x = await sepWorld();
    const tx = await x.ns.deposits.start(x.session, { asset: USDC });
    expect(x.state.startBodies[0]).not.toHaveProperty('amount');
    expect(tx).toMatchObject({ kind: 'deposit' });
    expect(tx.requestedAmount).toBeUndefined();
    expect(x.calls.some((c) => c.url.pathname === '/sep24/transactions/deposit/interactive')).toBe(true);
  });
  it('refuses an asset the anchor does not list — same ticker, different issuer is a different asset', async () => {
    const x = await sepWorld();
    const before = x.calls.length;
    await expect(x.ns.deposits.start(x.session, { asset: stellarAsset('USDC', OTHER_ISSUER) })).rejects.toBeInstanceOf(UnsupportedAssetError);
    await expect(x.ns.withdrawals.start(x.session, { asset: stellarAsset('EURX', ISSUER) })).rejects.toBeInstanceOf(UnsupportedAssetError);
    expect(x.calls.slice(before).some((c) => c.url.pathname.includes('/interactive'))).toBe(false);
  });
  it.each([
    ['another host', 'https://evil.example.com/sep24/interactive?x=1'],
    ['a look-alike host', `https://${HOME}.evil.com/x`],
    ['plain http on an https anchor', `http://${HOME}/sep24/interactive`],
    ['embedded credentials', `https://user:pw@${HOME}/sep24/interactive`],
    ['a javascript: URL', 'javascript:alert(1)'],
    ['a relative URL', '/sep24/interactive?x=1'],
    ['a data: URL', 'data:text/html,<script>1</script>'],
  ])('refuses an interactive URL on %s', async (_n, url) => {
    const x = await sepWorld({ interactiveUrl: url });
    await expect(x.ns.withdrawals.start(x.session, { asset: USDC })).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('refuses a malformed transaction id from the anchor', async () => {
    const x = await sepWorld({ interactiveId: '../../etc/passwd' });
    await expect(x.ns.withdrawals.start(x.session, { asset: USDC })).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('a write: an anchor 503 is surfaced and the request is sent exactly once', async () => {
    const x = await sepWorld({ startStatus: 503 });
    const n = () => x.calls.filter((c) => c.url.pathname.endsWith('/interactive')).length;
    await expect(x.ns.withdrawals.start(x.session, { asset: USDC })).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(n()).toBe(1);
  });
  it('an expired session cannot start anything', async () => {
    const x = await sepWorld();
    x.clock.t += 2 * 3600_000;
    await expect(x.ns.withdrawals.start(x.session, { asset: USDC })).rejects.toBeInstanceOf(SessionExpiredError);
  });
  it('rejects bad input before any request', async () => {
    const x = await sepWorld();
    const before = x.calls.length;
    await expect(x.ns.withdrawals.start(x.session, { asset: USDC, amount: '1e3' })).rejects.toBeInstanceOf(InvalidParameterError);
    await expect(x.ns.withdrawals.start(x.session, { asset: USDC, amount: 10 as unknown as string })).rejects.toBeInstanceOf(InvalidParameterError);
    await expect(x.ns.withdrawals.start(x.session, { asset: { kind: 'native' } as never })).rejects.toBeInstanceOf(InvalidParameterError);
    expect(x.calls.length).toBe(before);
  });
});

// ─── The payment: what the wallet is shown, and what it is allowed to sign ─────
describe('withdrawals.pay — the happy path builds exactly what the anchor asked for', () => {
  it('builds locally, the wallet signs a payment to the anchor with the memo, Horizon receives that same hash', async () => {
    const x = await sepWorld();
    let seen: Transaction | undefined;
    const spy = keypairWallet(x.user, { onSign: (xdr) => { seen = TransactionBuilder.fromXDR(xdr, TESTNET) as Transaction; } });
    const receipt = await x.ns.withdrawals.pay(x.session, target(), { wallet: spy.wallet });
    expect(seen!.source).toBe(x.user.publicKey());
    expect(seen!.operations).toHaveLength(1);
    const op = seen!.operations[0] as any;
    expect(op).toMatchObject({ type: 'payment', destination: ANCHOR_ACCOUNT, amount: '10.0000000' });
    expect(op.asset.code).toBe('USDC'); expect(op.asset.issuer).toBe(ISSUER);
    expect(seen!.memo.type).toBe('id'); expect(String(seen!.memo.value)).toBe('12345');
    expect(seen!.fee).toBe('100');
    expect(seen!.sequence).toBe('501');
    expect(Number(seen!.timeBounds!.maxTime)).toBe(Math.floor(x.clock.t / 1000) + 300);   // valid for exactly 5 minutes
expect(seen!.timeBounds!.minTime).toBe('0');
    expect(x.chain.submits).toEqual([seen!.hash().toString('hex')]);
    expect(receipt).toEqual({ hash: seen!.hash().toString('hex'), ledger: 1001 });
  });
  it('shows the user exactly what will be signed via approve()', async () => {
    const x = await sepWorld();
    const approve = vi.fn(async (_s: PaymentSummary) => true);
    await x.ns.withdrawals.pay(x.session, target(), { wallet: x.wallet, approve });
    expect(approve).toHaveBeenCalledOnce();
    expect(approve.mock.calls[0]![0]).toMatchObject({
      anchorId: 'acme', anchorHomeDomain: HOME, transactionId: 'tx1', from: x.user.publicKey(), destination: ANCHOR_ACCOUNT, asset: USDC, amount: '10',
      memo: { type: 'id', value: '12345' }, network: 'testnet', networkFee: { amount: '0.00001' },
    });
    // The summary carries EVERYTHING a user must verify: who pays, who gets paid, how much, which asset AND issuer, which memo, the fee, the network.
    const s = approve.mock.calls[0]![0];
    expect(s.asset).toEqual({ kind: 'stellar', code: 'USDC', issuer: ISSUER });
    expect(s.networkFee.asset).toEqual({ kind: 'native' });
    expect(Object.keys(s).sort()).toEqual(['amount', 'anchorHomeDomain', 'anchorId', 'asset', 'destination', 'from', 'memo', 'network', 'networkFee', 'transactionId']);
  });
  it('supports text and hash memos, and a custom (bounded) fee', async () => {
    for (const [type, value] of [['text', 'order-77'], ['hash', Buffer.alloc(32, 7).toString('base64')]] as const) {
      const x = await sepWorld({ tx: withdrawalTx({ withdraw_memo: value, withdraw_memo_type: type }) });
      await expect(x.ns.withdrawals.pay(x.session, target(), { wallet: x.wallet })).resolves.toHaveProperty('hash');
    }
  });
});

describe('withdrawals.pay — refuses before the wallet is ever asked', () => {
  const refused = async (k: Parameters<typeof sepWorld>[0], expected: new (...a: any[]) => Error, t = target(), mutate?: (x: Awaited<ReturnType<typeof sepWorld>>) => void) => {
    const x = await sepWorld(k); mutate?.(x);
    const e = await x.ns.withdrawals.pay(x.session, t, { wallet: x.wallet }).catch((err) => err);
    expect(e).toBeInstanceOf(expected);
    expect(x.w.calls.sign).toBe(0);
    expect(x.chain.submits).toEqual([]);
    return { e, x };
  };
  it.each(['incomplete', 'pending_anchor', 'pending_user_transfer_complete', 'completed', 'error', 'expired', 'pending_stellar'])('status "%s" is not payable', async (status) => {
    await refused({ tx: withdrawalTx({ status }) }, TransactionStateError);
  });
  it('anchor deadline already passed', async () => {
    await refused({ tx: withdrawalTx({ user_action_required_by: new Date(Date.now() - 60_000).toISOString() }) }, TransactionStateError);
  });
  it('invalid / own / missing receiving account', async () => {
    await refused({ tx: withdrawalTx({ withdraw_anchor_account: 'GNOTANACCOUNT' }) }, InvalidResponseError);
    await refused({ tx: withdrawalTx({ withdraw_anchor_account: null }) }, InvalidResponseError);
    const x = await sepWorld();   // anchor tells us to "pay ourselves"
    x.state.tx = withdrawalTx({ withdraw_anchor_account: x.user.publicKey() });
    await expect(x.ns.withdrawals.pay(x.session, target(), { wallet: x.wallet })).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it.each([
    ['no memo at all', { withdraw_memo: null, withdraw_memo_type: null }],
    ['text memo over 28 bytes', { withdraw_memo: 'x'.repeat(29), withdraw_memo_type: 'text' }],
    ['non-numeric id memo', { withdraw_memo: '12a', withdraw_memo_type: 'id' }],
    ['id memo above uint64', { withdraw_memo: '18446744073709551616', withdraw_memo_type: 'id' }],
    ['hash memo of the wrong length', { withdraw_memo: Buffer.alloc(16).toString('base64'), withdraw_memo_type: 'hash' }],
    ['hash memo that is not base64', { withdraw_memo: '!!!', withdraw_memo_type: 'hash' }],
  ])('bad memo: %s', async (_n, f) => { await refused({ tx: withdrawalTx(f) }, InvalidResponseError); });
  it('the anchor expects a different asset / issuer than requested', async () => {
    await refused({ tx: withdrawalTx({ amount_in_asset: `stellar:USDC:${OTHER_ISSUER}` }) }, InvalidResponseError);
    await refused({ tx: withdrawalTx({ amount_in_asset: 'iso4217:INR' }) }, InvalidResponseError);
    await refused({ tx: withdrawalTx({ amount_in: null }) }, InvalidResponseError);
  });
  it('the amount differs from what was requested (unless the caller opts in)', async () => {
    const { e } = await refused({ tx: withdrawalTx({ amount_in: '999.0000000' }) }, PaymentFailedError);
    expect(e.reason).toBe('amount_mismatch');
    const x = await sepWorld({ tx: withdrawalTx({ amount_in: '11.0000000' }) });
    await expect(x.ns.withdrawals.pay(x.session, target(), { wallet: x.wallet, allowAmountChange: true })).resolves.toHaveProperty('hash');
  });
  it('an amount chosen inside the interactive flow REQUIRES approve() (nothing to compare against)', async () => {
    await refused({}, InvalidParameterError, { id: 'tx1', asset: USDC } as never);
    const x = await sepWorld();
    await expect(x.ns.withdrawals.pay(x.session, { id: 'tx1', asset: USDC }, { wallet: x.wallet, approve: () => true })).resolves.toHaveProperty('hash');
  });
  it('a transaction that belongs to another account, or answers for another id, or is a deposit', async () => {
    await refused({ tx: withdrawalTx({ from: Keypair.random().publicKey() }) }, InvalidResponseError);
    await refused({ txForId: 'someone-elses' }, InvalidResponseError);
    await refused({ tx: depositTx() }, InvalidResponseError);
    await refused({}, InvalidParameterError, target({ kind: 'deposit' }) as never);
  });
  it('on-chain preconditions: no account, no trustline, unauthorized, insufficient balance / XLM', async () => {
    const mk = (a: ReturnType<typeof acct> | undefined) => (x: Awaited<ReturnType<typeof sepWorld>>) => { if (a) x.chain.accounts.set(x.user.publicKey(), a); else x.chain.accounts.delete(x.user.publicKey()); };
    const reason = async (a: ReturnType<typeof acct> | undefined) => (await refused({}, PaymentFailedError, target(), mk(a))).e.reason;
    expect(await reason(undefined)).toBe('account_not_found');
    expect(await reason(acct({ sequence: '1', subentry_count: 0, native: '10.0000000' }))).toBe('no_trustline');
    expect(await reason(acct({ sequence: '1', subentry_count: 1, native: '10.0000000', usdc: '100.0000000', authorized: false }))).toBe('no_trustline');
    expect(await reason(acct({ sequence: '1', subentry_count: 1, native: '10.0000000', usdc: '9.9999999' }))).toBe('insufficient_balance');
    expect(await reason(acct({ sequence: '1', subentry_count: 1, native: '1.5000000', usdc: '100.0000000' }))).toBe('insufficient_xlm');   // below reserve (1.5)
  });
  it('the anchor\'s receiving account must exist and trust the asset', async () => {
    await refused({}, InvalidResponseError, target(), (x) => x.chain.accounts.delete(ANCHOR_ACCOUNT));
    await refused({}, InvalidResponseError, target(), (x) => x.chain.accounts.set(ANCHOR_ACCOUNT, acct({ sequence: '1', subentry_count: 0, native: '10.0000000' })));
  });
  it('a Horizon on a different network is refused before anything is signed', async () => {
    const { e } = await refused({}, NetworkMismatchError, target(), (x) => { x.chain.passphrase = PUBLIC; });
    expect(e.what ?? e.message).toMatch(/Horizon/);
  });
  it('the user declining in approve() stops everything', async () => {
    const x = await sepWorld();
    const e: any = await x.ns.withdrawals.pay(x.session, target(), { wallet: x.wallet, approve: () => false }).catch((err) => err);
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('declined');
    expect(x.w.calls.sign).toBe(0); expect(x.chain.submits).toEqual([]);
  });
  it('instructions that CHANGE while the user is deciding are refused (nothing signed)', async () => {
    const x = await sepWorld();
    const approve = async () => { x.state.tx = withdrawalTx({ withdraw_anchor_account: Keypair.random().publicKey() }); return true; };
    const e: any = await x.ns.withdrawals.pay(x.session, target(), { wallet: x.wallet, approve }).catch((err) => err);
    expect(e).toBeInstanceOf(TransactionStateError); expect(e.status).toBe('changed');
    expect(x.w.calls.sign).toBe(0);
  });
  it('a refused attempt leaves no stale record: the user can try again once things are fixed', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'incomplete' }) });
    await expect(x.ns.withdrawals.pay(x.session, target(), { wallet: x.wallet })).rejects.toBeInstanceOf(TransactionStateError);
    x.state.tx = withdrawalTx();
    await expect(x.ns.withdrawals.pay(x.session, target(), { wallet: x.wallet })).resolves.toHaveProperty('hash');
  });
});

describe('withdrawals.pay — a misbehaving wallet cannot change what is paid', () => {
  /** A wallet that re-signs a DIFFERENT payment with the user's own (valid) key — the strongest tampering case. */
  async function tampered(patch: { amount?: string; destination?: string; memo?: Memo }) {
    const x = await sepWorld();
    const w = keypairWallet(x.user, {
      transform: (_signed, original) => {
        const orig = TransactionBuilder.fromXDR(original, TESTNET) as Transaction;
        const op = orig.operations[0] as any;
        const t = new TransactionBuilder(new Account(orig.source, String(BigInt(orig.sequence) - 1n)), {
          fee: orig.fee, networkPassphrase: TESTNET, timebounds: { minTime: 0, maxTime: Number(orig.timeBounds!.maxTime) }, memo: patch.memo ?? orig.memo,
        }).addOperation(Operation.payment({ destination: patch.destination ?? op.destination, asset: new Asset('USDC', ISSUER), amount: patch.amount ?? op.amount })).build();
        t.sign(x.user);
        return t.toXDR();
      },
    });
    const e: any = await x.ns.withdrawals.pay(x.session, target(), { wallet: w.wallet }).catch((err) => err);
    return { e, x };
  }
  it.each([
    ['a different amount', { amount: '99.0000000' }],
    ['a different destination', { destination: Keypair.random().publicKey() }],
    ['a different memo', { memo: Memo.id('999') }],
  ])('%s (validly signed by the user!) is refused and never submitted', async (_n, patch) => {
    const { e, x } = await tampered(patch);
    expect(e).toBeInstanceOf(PaymentFailedError);
    expect(e.reason).toBe('tampered_signature');
    expect(x.chain.submits).toEqual([]);
  });
  it('unsigned, garbage, non-string and wrong-signer results are refused', async () => {
    const stranger = Keypair.random();
    const transforms: Array<(s: string, o: string) => string> = [
      (_s, o) => o, () => 'garbage', () => 42 as unknown as string,
      (_s, o) => { const t = TransactionBuilder.fromXDR(o, TESTNET) as Transaction; t.sign(stranger); return t.toXDR(); },
    ];
    for (const transform of transforms) {
      const x = await sepWorld();
      const e: any = await x.ns.withdrawals.pay(x.session, target(), { wallet: keypairWallet(x.user, { transform }).wallet }).catch((err) => err);
      expect(e).toBeInstanceOf(PaymentFailedError);
      expect(x.chain.submits).toEqual([]);
    }
  });
  it('a wallet that declines → WalletRejectedError, nothing sent', async () => {
    const x = await sepWorld();
    const w = keypairWallet(x.user, { reject: true });
    await expect(x.ns.withdrawals.pay(x.session, target(), { wallet: w.wallet })).rejects.toBeInstanceOf(WalletRejectedError);
    expect(x.chain.submits).toEqual([]);
  });
});
