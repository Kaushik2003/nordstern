import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { stellarAsset } from '../../src/index.js';
import { keypairWallet, liveConfig, makeClient } from './_env.js';

const cfg = liveConfig();

/**
 * SIMULATOR ONLY. The dev simulator can "complete" the interactive step; a real anchor cannot (and we must not
 * try). This proves the SDK end to end over real HTTP sockets — NOT B6, which needs a real provisioned anchor.
 */
describe.skipIf(!cfg.simControlUrl)('SIMULATOR full flow over real HTTP (NOT B6)', () => {
  const complete = async (interactiveUrl: string) => {
    const id = new URL(interactiveUrl).searchParams.get('transaction_id')!;
    const r = await fetch(`${cfg.simControlUrl}/sim/complete`, { method: 'POST', body: new URLSearchParams({ id, amount: '10' }) });
    expect(r.ok).toBe(true);
  };

  it('quotes → auth → deposit (trustline added on demand) → withdrawal (paid, recorded, recovered) → completed', async () => {
    const ns = makeClient(cfg);
    const kp = Keypair.random();
    const wallet = keypairWallet(kp);
    const anchor = await ns.anchors.get(cfg.anchorId);
    const asset = stellarAsset(anchor.assets[0]!.code, anchor.assets[0]!.issuer!);
    const session = await ns.sessions.open({ anchorId: cfg.anchorId, wallet });

    // Deposit: the new account has no trustline, so the anchor parks the deposit in `pending_trust`.
    expect(await ns.deposits.canReceive(session, asset)).toMatchObject({ accountExists: true, hasTrustline: false });
    const dep = await ns.deposits.start(session, { asset, amount: '10' });
    await complete(dep.url);
    const needTrust = await ns.transactions.waitForStatus(session, dep, ['pending_trust'], { asset, intervalMs: 500, timeoutMs: 30_000 });
    expect(needTrust.status).toBe('pending_trust');
    expect((await ns.deposits.addTrustline(session, asset, { wallet })).status).toBe('added');
    const depDone = await ns.transactions.waitForTerminal(session, dep, { asset, intervalMs: 500, timeoutMs: 30_000 });
    expect(depDone.status).toBe('completed');
    expect(depDone.amountOut?.amount).toBe('10');

    // Withdrawal: pay exactly as instructed, with the record persisted first.
    const wd = await ns.withdrawals.start(session, { asset, amount: '5' });
    await complete(wd.url);
    const ready = await ns.transactions.waitForStatus(session, wd, ['pending_user_transfer_start'], { asset, intervalMs: 500, timeoutMs: 30_000 });
    expect(ready.status).toBe('pending_user_transfer_start');
    expect(ready.withdrawal?.memo?.type).toBe('id');
    const records: unknown[] = [];
    const summaries: unknown[] = [];
    const receipt = await ns.withdrawals.pay(session, wd, { wallet, approve: (s) => { summaries.push(s); return true; }, onBeforeSubmit: (r) => { records.push(r); } });
    expect(records).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ amount: '5', destination: ready.withdrawal!.anchorAccount, memo: ready.withdrawal!.memo, asset: { code: asset.code, issuer: asset.issuer } });
    expect(await ns.withdrawals.pay(session, wd, { wallet })).toEqual(receipt);              // replay, no second payment
    expect(await ns.withdrawals.recover(session, records[0] as never)).toEqual(receipt);       // restart recovery path
    const wdDone = await ns.transactions.waitForTerminal(session, wd, { asset, intervalMs: 500, timeoutMs: 30_000 });
    expect(wdDone).toMatchObject({ status: 'completed', phase: 'completed', stellarTransactionId: receipt.hash });
    expect(wdDone.amountOut?.asset).toEqual({ kind: 'fiat', code: 'INR' });
  });

  it('a user who is NOT the owner cannot read someone else\'s transaction', async () => {
    const ns = makeClient(cfg);
    const anchor = await ns.anchors.get(cfg.anchorId);
    const asset = stellarAsset(anchor.assets[0]!.code, anchor.assets[0]!.issuer!);
    const alice = await ns.sessions.open({ anchorId: cfg.anchorId, wallet: keypairWallet(Keypair.random()) });
    const bob = await ns.sessions.open({ anchorId: cfg.anchorId, wallet: keypairWallet(Keypair.random()) });
    const t = await ns.withdrawals.start(alice, { asset });
    await expect(ns.transactions.get(bob, t.id)).rejects.toMatchObject({ code: 'not_found' });
  });
});
