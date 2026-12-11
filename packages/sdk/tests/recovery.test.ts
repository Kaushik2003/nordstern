import { Keypair } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DuplicatePaymentError, InvalidParameterError, OutcomeUnknownError, PaymentFailedError, type PaymentRecord,
} from '../src/index.js';
import { ISSUER } from './_fixtures.js';
import { USDC, sepWorld } from './_sep24.js';

const target = { id: 'tx1', asset: USDC, requestedAmount: '10' };
type World = Awaited<ReturnType<typeof sepWorld>>;
afterEach(() => { vi.useRealTimers(); });
const err = async (p: Promise<unknown>) => (await p.then(() => undefined, (e) => e)) as any;

/** A crash right after submit: the response is lost AND Horizon reads are down, so the outcome is unknown. */
const world = () => sepWorld({ fakeDate: true });
async function unknownPayment(x: World) {
  const records: PaymentRecord[] = [];
  x.chain.submitMode = 'drop'; x.chain.lookupFailures = 1_000_000;
  const e = await err(x.ns.withdrawals.pay(x.session, target, { wallet: x.wallet, onBeforeSubmit: (r) => { records.push(r); } }));
  expect(e).toBeInstanceOf(OutcomeUnknownError);
  return { record: records[0]!, error: e };
}

describe('onBeforeSubmit — persist BEFORE money can move', () => {
  it('is called once, with a complete JSON-safe record, strictly before the transaction is sent', async () => {
    const x = await sepWorld();
    const seen: Array<{ r: PaymentRecord; submitsAtCall: number }> = [];
    const receipt = await x.ns.withdrawals.pay(x.session, target, { wallet: x.wallet, onBeforeSubmit: (r) => { seen.push({ r, submitsAtCall: x.chain.submits.length }); } });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.submitsAtCall).toBe(0);                                  // nothing had been submitted yet
    expect(seen[0]!.r).toEqual({
      v: 1, hash: receipt.hash, anchorId: 'acme', anchorTransactionId: 'tx1', account: x.user.publicKey(), network: 'testnet',
      maxTimeSec: expect.any(Number) as unknown as number, asset: `stellar:USDC:${ISSUER}`, amount: '10',
    });
    expect(seen[0]!.r.maxTimeSec).toBe(Math.floor(x.clock.t / 1000) + 300 - Math.floor((x.clock.t - x.clock.t) / 1000));
    expect(JSON.parse(JSON.stringify(seen[0]!.r))).toEqual(seen[0]!.r);       // survives a database/JSON round trip
  });
  it('FAILS CLOSED: if the app cannot persist, nothing is sent, the user is told, and a retry is allowed', async () => {
    const x = await sepWorld();
    const e = await err(x.ns.withdrawals.pay(x.session, target, { wallet: x.wallet, onBeforeSubmit: async () => { throw new Error('database is down'); } }));
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('not_recorded');
    expect(x.chain.submits).toEqual([]);
    await expect(x.ns.withdrawals.pay(x.session, target, { wallet: x.wallet, onBeforeSubmit: () => {} })).resolves.toHaveProperty('hash');
  });
  it('is awaited (an async persist finishes before the send)', async () => {
    const x = await sepWorld();
    let persisted = false;
    await x.ns.withdrawals.pay(x.session, target, { wallet: x.wallet, onBeforeSubmit: async () => { await new Promise((r) => setTimeout(r, 15)); persisted = true; } });
    expect(persisted).toBe(true);
  });
});

describe('recovering across a restart', () => {
  it('a persisted record settles the payment on a brand-new client: confirmed → receipt, and pay() then replays it', async () => {
    const x = await world();
    const { record, error } = await unknownPayment(x);
    expect(record.hash).toBe(error.hash);
    // --- the process restarts: new client, new session, no memory ---
    x.chain.lookupFailures = 0;
    x.chain.applied.set(record.hash, { successful: true, ledger: 9001 });    // it had actually landed
    const y = await x.restart();
    const r = await y.ns.withdrawals.recover(y.session, JSON.parse(JSON.stringify(record)));
    expect(r).toEqual({ hash: record.hash, ledger: 9001 });
    expect(await y.ns.withdrawals.pay(y.session, target, { wallet: x.wallet })).toEqual(r);   // replay: no second payment
    expect(x.chain.submits).toHaveLength(1);
  });
  it('definitively did not happen (expired unapplied) → recover() says so, and paying again is then allowed', async () => {
    const x = await world();
    const { record } = await unknownPayment(x);
    x.chain.lookupFailures = 0;
    x.clock.t += 400_000; vi.setSystemTime(x.clock.t);               // past the transaction's expiry + grace
    const y = await x.restart();
    const e = await err(y.ns.withdrawals.recover(y.session, record));
    expect(e).toBeInstanceOf(PaymentFailedError); expect(e.reason).toBe('expired');
    x.chain.submitMode = 'ok';
    await expect(y.ns.withdrawals.pay(y.session, target, { wallet: x.wallet })).resolves.toHaveProperty('hash');
    expect(x.chain.submits).toHaveLength(2);
  });
  it('still unresolved after the restart → OutcomeUnknownError, and the new instance now REFUSES to pay that transaction', async () => {
    const x = await world();
    const { record } = await unknownPayment(x);                              // Horizon reads still down
    const y = await x.restart();
    expect(await err(y.ns.withdrawals.recover(y.session, record))).toBeInstanceOf(OutcomeUnknownError);
    const signs = x.w.calls.sign;
    expect(await err(y.ns.withdrawals.pay(y.session, target, { wallet: x.wallet }))).toBeInstanceOf(DuplicatePaymentError);
    expect(x.w.calls.sign).toBe(signs);
  });
  it('rejects records that are not for this network/anchor/account, or are malformed', async () => {
    const x = await world();
    const { record } = await unknownPayment(x);
    const y = await x.restart();
    const bads: unknown[] = [
      { ...record, network: 'mainnet' }, { ...record, anchorId: 'other' }, { ...record, account: Keypair.random().publicKey() },
      { ...record, hash: 'xyz' }, { ...record, v: 2 }, { ...record, maxTimeSec: -1 }, { ...record, anchorTransactionId: '../x' }, null, 'junk', {},
    ];
    for (const bad of bads) expect(await err(y.ns.withdrawals.recover(y.session, bad as PaymentRecord))).toBeInstanceOf(InvalidParameterError);
  });
});

describe('what is NOT protected (so nobody assumes it is)', () => {
  it('a NEW client instance has no memory of earlier payments: without recover() it will happily pay again', async () => {
    const x = await world();
    await x.ns.withdrawals.pay(x.session, target, { wallet: x.wallet });
    const y = await x.restart();
    // The anchor transaction is still "awaiting payment" in this fake (a real anchor flips it once it sees the payment).
    await y.ns.withdrawals.pay(y.session, target, { wallet: x.wallet });
    expect(x.chain.submits.length).toBe(2);   // two separate instances => two payments: duplicate protection is per instance, NOT global
  });
});
