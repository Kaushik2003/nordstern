import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  AbortedError, InvalidParameterError, InvalidResponseError, NotFoundError, SEP24_STATUSES, SessionExpiredError, TERMINAL_STATUSES, TimeoutError, isTerminalStatus, phaseOf,
  type AnchorTransaction, type Sep24Status,
} from '../src/index.js';
import { ISSUER, OTHER_ISSUER } from './_fixtures.js';
import { USDC, depositTx, sepWorld, withdrawalTx } from './_sep24.js';

const collect = async (it: AsyncIterable<AnchorTransaction>) => { const out: AnchorTransaction[] = []; for await (const t of it) out.push(t); return out; };
const err = async (p: Promise<unknown>) => (await p.then(() => undefined, (e) => e)) as any;
// A real anchor only bumps `updated_at` when the status changes, so identical polls are identical.
const T = (status: string, extra: Record<string, unknown> = {}) => ({ status, updated_at: `2026-12-12T10:00:${String(SEP24_STATUSES.indexOf(status as Sep24Status)).padStart(2, '0')}.000Z`, ...extra });

describe('transactions.get — validated, typed, owned', () => {
  it('normalises a withdrawal: typed amounts (asset implied by what we started), phase, terminal, instructions', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ amount_out: '885.00', amount_out_asset: 'iso4217:INR', fee_details: { total: '0.1000000', asset: `stellar:USDC:${ISSUER}` }, kyc_verified: true }) });
    const t = await x.ns.transactions.get(x.session, 'tx1', { asset: USDC });
    expect(t).toMatchObject({ id: 'tx1', kind: 'withdrawal', status: 'pending_user_transfer_start', phase: 'awaiting_payment', terminal: false, kycVerified: true });
    expect(t.amountIn).toEqual({ asset: USDC, amount: '10' });
    expect(t.amountOut).toEqual({ asset: { kind: 'fiat', code: 'INR' }, amount: '885' });
    expect(t.fee).toEqual({ asset: USDC, amount: '0.1' });
    expect(t.withdrawal).toMatchObject({ memo: { type: 'id', value: '12345' } });
    expect(t.startedAt).toBeInstanceOf(Date);
  });
  it('accepts an InteractiveTransaction as the reference and checks its kind', async () => {
    const x = await sepWorld();
    const started = await x.ns.withdrawals.start(x.session, { asset: USDC });
    expect((await x.ns.transactions.get(x.session, started)).amountIn?.asset).toEqual(USDC);
    await expect(x.ns.transactions.get(x.session, { ...started, kind: 'deposit' })).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('normalises a deposit and keeps unknown-asset legs undefined rather than guessing', async () => {
    const x = await sepWorld({ tx: depositTx({ status: 'completed', completed_at: new Date().toISOString(), amount_in: '885.00', amount_out: '10.0000000', stellar_transaction_id: 'a'.repeat(64), to: undefined }) });
    const t = await x.ns.transactions.get(x.session, 'tx1', { asset: USDC });
    expect(t).toMatchObject({ kind: 'deposit', status: 'completed', phase: 'completed', terminal: true, stellarTransactionId: 'a'.repeat(64) });
    expect(t.amountIn).toBeUndefined();                       // fiat leg with no stated asset: not guessed
    expect(t.amountOut).toEqual({ asset: USDC, amount: '10' });
  });
  it('rejects statuses outside SEP-24 (terminal handling depends on knowing each one)', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_receiver' }) });
    await expect(x.ns.transactions.get(x.session, 'tx1')).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('accepts every status SEP-24 defines (incl. on_hold)', async () => {
    for (const status of SEP24_STATUSES) {
      const x = await sepWorld({ tx: withdrawalTx({ status }) });
      expect((await x.ns.transactions.get(x.session, 'tx1', { asset: USDC })).status).toBe(status);
    }
  });
  it.each([
    ['another account\'s deposit', depositTx({ to: Keypair.random().publicKey() })],
    ['another account\'s withdrawal', withdrawalTx({ from: Keypair.random().publicKey() })],
    ['a different issuer than requested', withdrawalTx({ amount_in_asset: `stellar:USDC:${OTHER_ISSUER}` })],
    ['an amount with more decimals than the asset allows', withdrawalTx({ amount_in: '1.123456789' })],
    ['fiat with more decimals than ISO 4217 allows (INR: 2)', withdrawalTx({ amount_out: '100.005', amount_out_asset: 'iso4217:INR' })],
    ['a malformed timestamp', withdrawalTx({ started_at: 'yesterday' })],
    ['an unrecognised asset string', withdrawalTx({ amount_out: '1', amount_out_asset: 'bitcoin' })],
  ])('refuses %s', async (_n, tx) => {
    const x = await sepWorld({ tx });
    await expect(x.ns.transactions.get(x.session, 'tx1', { asset: USDC })).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('a hostile more_info_url scheme is dropped (the field is informational only)', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ more_info_url: 'javascript:alert(1)' }) });
    expect((await x.ns.transactions.get(x.session, 'tx1')).moreInfoUrl).toBeUndefined();
    const y = await sepWorld({ tx: withdrawalTx({ more_info_url: 'https://bank.example.com/status/1' }) });
    expect((await y.ns.transactions.get(y.session, 'tx1')).moreInfoUrl).toBe('https://bank.example.com/status/1');
  });
  it('rejects a bad id before any request, and a mismatched answer after', async () => {
    const x = await sepWorld({ txForId: 'someone-elses' });
    const before = x.calls.length;
    await expect(x.ns.transactions.get(x.session, '../x')).rejects.toBeInstanceOf(InvalidParameterError);
    expect(x.calls.length).toBe(before);
    await expect(x.ns.transactions.get(x.session, 'tx1')).rejects.toBeInstanceOf(InvalidResponseError);
  });
});

describe('terminal states (SEP-24)', () => {
  const spec = ['completed', 'refunded', 'expired', 'no_market', 'too_small', 'too_large', 'error'];
  it('exactly the spec\'s terminal set; everything else keeps polling', () => {
    expect([...TERMINAL_STATUSES].sort()).toEqual([...spec].sort());
    for (const s of SEP24_STATUSES) expect(isTerminalStatus(s)).toBe(spec.includes(s));
  });
  it.each(spec)('watch() ends on terminal status "%s" after yielding it', async (status) => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'incomplete' }), txOverrides: [T('pending_anchor'), T(status)] });
    const seen = await collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000 }));
    expect(seen.map((t) => t.status)).toEqual(['incomplete', 'pending_anchor', status]);
    expect(seen.at(-1)!.terminal).toBe(true);
    expect(seen.slice(0, -1).every((t) => !t.terminal)).toBe(true);
    expect(x.state.txFetches).toBe(3);                          // and it stopped: no poll after the terminal one
  });
  it('a stuck non-terminal status ends in TimeoutError that says it is NOT final (and the last status)', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_anchor' }) });
    const e = await err(collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, timeoutMs: 10_000 })));
    expect(e).toBeInstanceOf(TimeoutError);
    expect(e.message).toMatch(/not in a final state.*pending_anchor/);
    expect(x.clock.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(10_000);
  });
});

describe('watch — behaviour', () => {
  it('yields only CHANGES by default, every poll with emitUnchanged', async () => {
    const mk = async (emitUnchanged: boolean) => {
      const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_anchor', updated_at: T('pending_anchor').updated_at }), txOverrides: [T('pending_anchor'), T('pending_anchor'), T('completed')] });
      return (await collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, emitUnchanged }))).map((t) => t.status);
    };
    expect(await mk(false)).toEqual(['pending_anchor', 'completed']);
    expect(await mk(true)).toEqual(['pending_anchor', 'pending_anchor', 'pending_anchor', 'completed']);
  });
  it('honours the configured interval', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'incomplete' }), txOverrides: [T('pending_anchor'), T('completed')] });
    await collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 2500 }));
    expect(x.clock.sleeps.filter((m) => m === 2500)).toHaveLength(2);
  });
  it('validates options (no hammering, no unbounded waits)', async () => {
    const x = await sepWorld();
    for (const o of [{ intervalMs: 100 }, { intervalMs: NaN }, { timeoutMs: 0 }, { timeoutMs: 25 * 3600_000 }, { maxConsecutiveErrors: -1 }, { maxConsecutiveErrors: 99 }]) {
      await expect(collect(x.ns.transactions.watch(x.session, 'tx1', o))).rejects.toBeInstanceOf(InvalidParameterError);
    }
    expect(x.state.txFetches).toBe(0);
  });
  it('transient failures back off and recover; the counter resets on success', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_anchor' }), faults: ['503', 'network', '500'], txOverrides: [T('completed')] });
    const seen = await collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, maxConsecutiveErrors: 3 }));
    expect(seen.map((t) => t.status)).toEqual(['pending_anchor', 'completed']);   // three different failures in a row, then it recovered
  });
  it('exponential backoff, capped', async () => {
    const x = await sepWorld({ faults: ['503', '503', '503'] });
    await collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, maxConsecutiveErrors: 5, timeoutMs: 600_000 })).catch(() => {});
    expect(x.clock.sleeps.slice(0, 3)).toEqual([1000, 2000, 4000]);
  });
  it('429 honours Retry-After', async () => {
    const x = await sepWorld({ faults: ['429:7'], tx: withdrawalTx({ status: 'completed' }) });
    await collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000 }));
    expect(x.clock.sleeps[0]).toBe(7000);
  });
  it('gives up after maxConsecutiveErrors with the last error', async () => {
    const x = await sepWorld({ faults: ['503', '503', '503', '503'] });
    const e = await err(collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, maxConsecutiveErrors: 2 })));
    expect(e?.code).toBe('service_unavailable');
    expect(x.state.txFetches).toBe(3);
  });
  it('non-transient problems stop at once: 404, malformed answer, rejected session, expired session', async () => {
    for (const [fault, cls] of [['404', NotFoundError], ['garbage', InvalidResponseError], ['401', SessionExpiredError]] as const) {
      const x = await sepWorld({ faults: [fault] });
      expect(await err(collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000 })))).toBeInstanceOf(cls);
      expect(x.state.txFetches).toBe(1);
    }
    const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_anchor' }) });
    const it = x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, timeoutMs: 24 * 3600_000 });
    await it.next();
    x.clock.t += 2 * 3600_000;                               // the session expires while we are watching
    expect(await err(it.next())).toBeInstanceOf(SessionExpiredError);
  });
});

describe('watch — cancellation', () => {
  it('abort during the sleep between polls → AbortedError, no further requests', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_anchor' }) });
    const ac = new AbortController();
    const it = x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, signal: ac.signal });
    await it.next();
    const fetched = x.state.txFetches;
    const next = err(it.next());
    ac.abort();
    expect(await next).toBeInstanceOf(AbortedError);
    expect(x.state.txFetches).toBe(fetched);                 // aborted while sleeping: it never polled again
  });
  it('the sleep between polls is itself cancellable (a sleep that never ends is abandoned on abort)', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_anchor' }), sleep: () => new Promise<void>(() => {}) });
    const ac = new AbortController();
    const it = x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, signal: ac.signal });
    await it.next();
    const p = err(it.next());
    setTimeout(() => ac.abort(), 10);
    expect(await p).toBeInstanceOf(AbortedError);
    expect(x.state.txFetches).toBe(1);
  });
  it('abort during a hung request → AbortedError (not a retry)', async () => {
    const x = await sepWorld({ faults: ['hang'] });
    const ac = new AbortController();
    const p = err(collect(x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000, signal: ac.signal })));
    setTimeout(() => ac.abort(), 20);
    expect(await p).toBeInstanceOf(AbortedError);
    expect(x.state.txFetches).toBe(1);
  });
  it('an already-aborted signal makes no request', async () => {
    const x = await sepWorld();
    const ac = new AbortController(); ac.abort();
    expect(await err(collect(x.ns.transactions.watch(x.session, 'tx1', { signal: ac.signal })))).toBeInstanceOf(AbortedError);
    expect(x.state.txFetches).toBe(0);
  });
  it('breaking out of for-await stops polling', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_anchor' }) });
    for await (const _t of x.ns.transactions.watch(x.session, 'tx1', { intervalMs: 1000 })) break;
    const n = x.state.txFetches;
    await new Promise((r) => setTimeout(r, 30));
    expect(x.state.txFetches).toBe(n);
  });
});

describe('waitForTerminal / waitForStatus', () => {
  it('waitForTerminal returns the final snapshot', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'pending_anchor' }), txOverrides: [T('pending_stellar'), T('completed', { amount_out: '885.00', amount_out_asset: 'iso4217:INR' })] });
    const t = await x.ns.transactions.waitForTerminal(x.session, 'tx1', { intervalMs: 1000, asset: USDC });
    expect(t).toMatchObject({ status: 'completed', terminal: true, phase: 'completed' });
  });
  it('waitForStatus resolves on the wanted status, OR on a terminal one (callers must check which)', async () => {
    const a = await sepWorld({ tx: withdrawalTx({ status: 'incomplete' }), txOverrides: [T('pending_user_transfer_start')] });
    expect((await a.ns.transactions.waitForStatus(a.session, 'tx1', ['pending_user_transfer_start'], { intervalMs: 1000 })).status).toBe('pending_user_transfer_start');
    const b = await sepWorld({ tx: withdrawalTx({ status: 'incomplete' }), txOverrides: [T('expired')] });
    expect((await b.ns.transactions.waitForStatus(b.session, 'tx1', ['pending_user_transfer_start'], { intervalMs: 1000 })).status).toBe('expired');
    await expect(a.ns.transactions.waitForStatus(a.session, 'tx1', [])).rejects.toBeInstanceOf(InvalidParameterError);
  });
  it('end to end (fakes): start → wait for payable → pay → watch to completion', async () => {
    const x = await sepWorld({ tx: withdrawalTx({ status: 'incomplete', amount_in: undefined, withdraw_anchor_account: undefined, withdraw_memo: undefined, withdraw_memo_type: undefined }) });
    const started = await x.ns.withdrawals.start(x.session, { asset: USDC, amount: '10' });
    x.state.seq.push(T('pending_user_transfer_start', { amount_in: '10.0000000', withdraw_anchor_account: withdrawalTx().withdraw_anchor_account, withdraw_memo: '12345', withdraw_memo_type: 'id' }));
    const ready = await x.ns.transactions.waitForStatus(x.session, started, ['pending_user_transfer_start'], { intervalMs: 1000 });
    expect(ready.status).toBe('pending_user_transfer_start');
    const receipt = await x.ns.withdrawals.pay(x.session, started, { wallet: x.wallet });
    x.state.seq.push(T('pending_stellar', { stellar_transaction_id: receipt.hash }), T('completed', { stellar_transaction_id: receipt.hash, amount_out: '885.00', amount_out_asset: 'iso4217:INR' }));
    const done = await x.ns.transactions.waitForTerminal(x.session, started, { intervalMs: 1000 });
    expect(done).toMatchObject({ status: 'completed', stellarTransactionId: receipt.hash });
    expect(done.amountOut?.amount).toBe('885');
  });
});

// ─── The mapping must not drift from the customer app's ────────────────────────
describe('phase mapping parity with anchor-client (no duplicated business rules)', () => {
  const file = fileURLToPath(new URL('../../../anchor-template/anchor-client/lib/anchor.ts', import.meta.url));
  /** Deliberate, documented deviations: SEP-24 terminal failures the app currently shows as "processing" forever. */
  const DEVIATIONS: Record<string, { app: string; sdk: string }> = {
    no_market: { app: 'processing', sdk: 'failed' }, too_small: { app: 'processing', sdk: 'failed' }, too_large: { app: 'processing', sdk: 'failed' },
  };
  it.skipIf(!existsSync(file))('is identical to anchor-client toPhase except the listed terminal-state corrections', () => {
    const src = readFileSync(file, 'utf8');
    const m = /function toPhase\([^)]*\)[^{]*\{([\s\S]*?)\n\}/.exec(src);
    expect(m, 'could not find toPhase in anchor-client: update this parity test with the file').not.toBeNull();
    // The function body only uses plain JS (the signature's types are the only TS in it).
    const appPhase = new Function('status', m![1]!) as (status: string) => string;
    const diffs: Record<string, { app: string; sdk: string }> = {};
    for (const s of SEP24_STATUSES) { const app = appPhase(s), sdk = phaseOf(s); if (app !== sdk) diffs[s] = { app, sdk }; }
    expect(diffs).toEqual(DEVIATIONS);
  });
  it('every deviation is a SEP-24 terminal failure (the only reason to deviate)', () => {
    for (const s of Object.keys(DEVIATIONS)) { expect(isTerminalStatus(s as Sep24Status)).toBe(true); expect(phaseOf(s as Sep24Status)).toBe('failed'); }
  });
  it('phase is total over the spec and terminal statuses map to a final phase', () => {
    for (const s of SEP24_STATUSES) expect(typeof phaseOf(s)).toBe('string');
    for (const s of TERMINAL_STATUSES) expect(['completed', 'refunded', 'failed']).toContain(phaseOf(s));
  });
});
