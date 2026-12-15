import { Address, Keypair, Networks, StrKey, TransactionBuilder, xdr, scValToNative } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from './_harness.js';

// Deposits to a CONTRACT (C…) account: the SAC transfer builder, crash recovery matching and the reconciler's patience.
const TREASURY = Keypair.random(); const ISSUER = Keypair.random().publicKey();
const WALLET = StrKey.encodeContract(Buffer.alloc(32, 5));
process.env.TREASURY_PUBLIC = TREASURY.publicKey(); process.env.TREASURY_SECRET = TREASURY.secret();
process.env.ASSET_CODE = 'USDC'; process.env.ASSET_ISSUER_PUBLIC = ISSUER; process.env.NETWORK_PASSPHRASE = Networks.TESTNET;

let S: typeof import('../stellar.js'); let Real: typeof import('../stellar.js');   // S is partly mocked (reconciler tests); Real is the actual module
let tdb: TestDb; let pool: Pool; let R: typeof import('../releases.js');
const server = (o: { statuses?: string[]; sendStatus?: string; prepareFails?: boolean } = {}) => {
  const calls = { send: [] as any[], prepared: [] as any[], get: 0 }; const statuses = [...(o.statuses ?? ['SUCCESS'])];
  return { calls, s: {
    getAccount: async () => ({ accountId: () => TREASURY.publicKey(), sequenceNumber: () => '100', incrementSequenceNumber() {} }),
    prepareTransaction: async (tx: any) => { if (o.prepareFails) throw new Error('simulation failed: contract error'); calls.prepared.push(tx); return tx; },
    sendTransaction: async (tx: any) => { calls.send.push(tx); return { status: o.sendStatus ?? 'PENDING', hash: tx.hash().toString('hex') }; },
    getTransaction: async () => { calls.get++; return { status: statuses.length > 1 ? statuses.shift()! : statuses[0]! }; },
  } };
};
// DB first: config.ts reads DATABASE_URL at import time.
beforeAll(async () => { tdb = await startTestDb(); pool = tdb.pool; process.env.ASSET_ISSUER_PUBLIC = ISSUER; vi.resetModules(); S = await import('../stellar.js'); Real = await vi.importActual('../stellar.js'); R = await import('../releases.js'); }, 180_000);
afterAll(async () => { await tdb?.stop(); });

describe('sendUsdcToContract builds exactly one SAC transfer from the treasury', () => {
  it('invokes transfer(from=treasury, to=wallet, amount stroops) on the asset contract, with the memo and a 30 s deadline', async () => {
    const { s, calls } = server(); const order: string[] = []; let persisted = '';
    const wrapped = { ...s, sendTransaction: async (tx: any) => { order.push('send'); return s.sendTransaction(tx); } };
    const hash = await S.sendUsdcToContract(WALLET, '12.3456789', 'MEMO1234', { server: wrapped, sleep: async () => {}, onBeforeSend: async (h) => { order.push('persist'); persisted = h; } });
    expect(hash).toMatch(/^[0-9a-f]{64}$/); expect(calls.send).toHaveLength(1);
    expect(order).toEqual(['persist', 'send']);                                       // the hash is durable BEFORE the network can see the tx
    expect(persisted).toBe(hash);                                                      // …and is the hash of the transaction actually sent
    const tx = calls.send[0]; expect(tx.source).toBe(TREASURY.publicKey()); expect(tx.memo.type).toBe('none');   // Soroban transactions cannot carry a memo
    expect(Number(tx.timeBounds.maxTime) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(31); expect(Number(tx.timeBounds.maxTime) - Math.floor(Date.now() / 1000)).toBeGreaterThan(20);
    const op = tx.operations[0]; expect(op.type).toBe('invokeHostFunction');
    const inv = op.func.invokeContract();
    expect(inv.functionName().toString()).toBe('transfer');
    const [from, to, amt] = inv.args();
    expect(Address.fromScVal(from).toString()).toBe(TREASURY.publicKey()); expect(Address.fromScVal(to).toString()).toBe(WALLET);
    expect(scValToNative(amt)).toBe(123456789n);                                        // 12.3456789 × 1e7
    expect(Address.fromScAddress(inv.contractAddress()).toString()).toMatch(/^C/);
  });
  it('polls a pending transaction until it succeeds', async () => {
    const { s, calls } = server({ statuses: ['NOT_FOUND', 'NOT_FOUND', 'SUCCESS'] });
    await S.sendUsdcToContract(WALLET, '1', undefined, { server: s, sleep: async () => {} });
    expect(calls.get).toBe(3); expect(calls.send).toHaveLength(1);
  });
  it('a failed simulation sends NOTHING and persists NO hash', async () => {
    const { s, calls } = server({ prepareFails: true }); let persisted = false;
    await expect(S.sendUsdcToContract(WALLET, '1', 'M', { server: s, onBeforeSend: async () => { persisted = true; } })).rejects.toThrow(/simulation failed/); expect(calls.send).toHaveLength(0); expect(persisted).toBe(false);
  });
  it.each(['ERROR', 'TRY_AGAIN_LATER'])('a %s submit is reported as nothing-landed', async (sendStatus) => {
    const { s } = server({ sendStatus });
    await expect(S.sendUsdcToContract(WALLET, '1', 'M', { server: s })).rejects.toThrow(/nothing landed/);
  });
  it('an on-chain FAILURE is an error (the release is marked failed and reconciled, never silently complete)', async () => {
    const { s } = server({ statuses: ['FAILED'] });
    await expect(S.sendUsdcToContract(WALLET, '1', 'M', { server: s, sleep: async () => {} })).rejects.toThrow(/failed on-chain/);
  });
  it('an unconfirmed submit throws UnconfirmedTransferError ("may still land") and is NEVER resent by this function', async () => {
    let t = 0; const { s, calls } = server({ statuses: ['NOT_FOUND'] });
    const e: any = await S.sendUsdcToContract(WALLET, '1', 'M', { server: s, now: () => (t += 20_000), sleep: async () => {} }).catch((x) => x);
    expect(e).toBeInstanceOf(Real.UnconfirmedTransferError); expect(e.hash).toMatch(/^[0-9a-f]{64}$/); expect(e.message).toMatch(/may still land/);
    expect(calls.send).toHaveLength(1);
  });
  it('a status lookup that FAILS after the send (e.g. an RPC decode error) is "unconfirmed", never "failed"', async () => {
    const { s } = server(); const broken = { ...s, getTransaction: async () => { throw new Error('Bad union switch: 4'); } };
    await expect(S.sendUsdcToContract(WALLET, '1', 'M', { server: broken, sleep: async () => {} })).rejects.toBeInstanceOf(Real.UnconfirmedTransferError);
  });
  it.each(['0', '-1', 'abc', '1.00000001'])('rejects the amount %j before touching the network', async (amount) => {
    const { s, calls } = server();
    await expect(S.sendUsdcToContract(WALLET, amount, 'M', { server: s })).rejects.toThrow(); expect(calls.send).toHaveLength(0);
  });
  it('refuses a classic destination', async () => {
    await expect(S.sendUsdcToContract(Keypair.random().publicKey(), '1', 'M', { server: server().s })).rejects.toThrow(/not a contract/);
  });
});

describe('assetContractReady: the asset contract must exist before a smart-wallet deposit is accepted', () => {
  const srv = (entries: unknown[] | Error) => ({ calls: 0, getLedgerEntries: async function () { (this as any).calls++; if (entries instanceof Error) throw entries; return { entries }; } }) as any;
  it('deployed → true, and the positive answer is cached', async () => {
    Real._resetSacCache(); const s = srv([{}]); let t = 1000;
    expect(await Real.assetContractReady({ server: s, now: () => t })).toBe(true); t += 60_000;
    expect(await Real.assetContractReady({ server: s, now: () => t })).toBe(true); expect(s.calls).toBe(1);
  });
  it('missing → false and NEVER cached (a later deployment is picked up at once)', async () => {
    Real._resetSacCache(); const missing = srv([]);
    expect(await Real.assetContractReady({ server: missing })).toBe(false);
    expect(await Real.assetContractReady({ server: srv([{}]) })).toBe(true);
  });
  it('a lookup error is "not ready" (fail closed), not an exception', async () => {
    Real._resetSacCache(); expect(await Real.assetContractReady({ server: srv(new Error('rpc down')) })).toBe(false);
  });
});

describe('contract accounts have no trustline: they can always receive', () => {
  it('hasUsdcTrustline is true for C… without any network call; isContractAccount discriminates', async () => {
    expect(S.isContractAccount(WALLET)).toBe(true); expect(S.isContractAccount(Keypair.random().publicKey())).toBe(false);
    expect(await S.hasUsdcTrustline(WALLET)).toBe(true);
  });
});

describe('findContractTransfer asks the chain about the EXACT recorded hash', () => {
  const horizonWith = (rec: any | Error) => ({ transactions: () => ({ transaction: () => ({ call: async () => { if (rec instanceof Error) throw rec; return rec; } }) }) }) as any;
  const landed = (o: Record<string, unknown> = {}, successful = true) => ({ successful, operations: async () => ({ records: [{ type: 'invoke_host_function', asset_balance_changes: [{ type: 'transfer', to: WALLET, amount: '5.0000000', asset_code: 'USDC', asset_issuer: ISSUER, ...o }] }] }) });
  it('landed + successful + exact transfer → adopted', async () => { expect(await Real.findContractTransfer('h1', WALLET, '5', horizonWith(landed()))).toEqual({ hash: 'h1' }); });
  it('unknown hash (404) → null (not on chain)', async () => { expect(await Real.findContractTransfer('h1', WALLET, '5', horizonWith(Object.assign(new Error('Not Found'), { response: { status: 404 } })))).toBeNull(); });
  it('a FAILED transaction is not a payment', async () => { expect(await Real.findContractTransfer('h1', WALLET, '5', horizonWith(landed({}, false)))).toBeNull(); });
  it.each([['amount', { amount: '4.9999999' }], ['destination', { to: StrKey.encodeContract(Buffer.alloc(32, 1)) }]])('a transaction that paid a different %s is not this deposit', async (_n, o) => {
    expect(await Real.findContractTransfer('h1', WALLET, '5', horizonWith(landed(o)))).toBeNull();
  });
  it('any other Horizon error is surfaced (never read as "not on chain" → never causes a resend)', async () => {
    await expect(Real.findContractTransfer('h1', WALLET, '5', horizonWith(Object.assign(new Error('boom'), { response: { status: 503 } })))).rejects.toThrow('boom');
  });
});

describe('crash recovery recognises a landed SAC transfer (opPaysDestination)', () => {
  const sac = (o: Record<string, unknown> = {}) => ({ type: 'invoke_host_function', asset_balance_changes: [{ type: 'transfer', from: TREASURY.publicKey(), to: WALLET, amount: '12.3456789', asset_code: 'USDC', asset_issuer: ISSUER, ...o }] });
  it('matches exact destination/amount/asset (decimal-exact, not float)', () => {
    expect(S.opPaysDestination(sac(), WALLET, '12.3456789')).toBe(true);
    expect(S.opPaysDestination(sac({ amount: '12.3456780' }), WALLET, '12.345678')).toBe(true);     // trailing zeros are not a difference
  });
  it.each([['other destination', { to: StrKey.encodeContract(Buffer.alloc(32, 6)) }], ['other amount', { amount: '12.3456788' }], ['other issuer', { asset_issuer: Keypair.random().publicKey() }], ['other asset', { asset_code: 'EURC' }], ['not a transfer', { type: 'mint' }]])('does not match %s', (_n, o) => {
    expect(S.opPaysDestination(sac(o), WALLET, '12.3456789')).toBe(false);
  });
  it('still matches classic payments, and ignores unrelated operations', () => {
    expect(S.opPaysDestination({ type: 'payment', to: 'GDEST', asset_code: 'USDC', asset_issuer: ISSUER, amount: '5.0000000' }, 'GDEST', '5')).toBe(true);
    expect(S.opPaysDestination({ type: 'manage_data' }, WALLET, '1')).toBe(false); expect(S.opPaysDestination(null, WALLET, '1')).toBe(false);
    expect(S.opPaysDestination({ type: 'invoke_host_function' }, WALLET, '1')).toBe(false);
  });
});

describe('the reconciler is patient with an asynchronous contract transfer', () => {
  const h = vi.hoisted(() => ({ find: vi.fn(), findC: vi.fn(), send: vi.fn(), reserve: vi.fn() }));
  vi.mock('../stellar.js', async (orig) => ({ ...(await orig<typeof import('../stellar.js')>()), findTreasuryPayment: h.find, findContractTransfer: h.findC, sendUsdc: h.send, assertTreasuryReserve: h.reserve }));
  vi.mock('../platform.js', () => ({ patchTransaction: vi.fn(async () => {}), fetchTransaction: vi.fn(async () => ({ status: 'pending_anchor' })), listTransactions: vi.fn(async () => []) }));
  beforeEach(async () => { await pool.query('TRUNCATE nordstern.deposit_releases'); h.find.mockReset().mockResolvedValue(null); h.findC.mockReset().mockResolvedValue(null); h.send.mockReset().mockResolvedValue('H'.repeat(64)); h.reserve.mockReset(); });
  const row = (id: string, dest: string, ageSec: number) => pool.query(
    `INSERT INTO nordstern.deposit_releases (transaction_id,destination,amount_usdc,amount_inr,inr_per_usdc,rate_source,memo,status,attempts,updated_at)
     VALUES ($1,$2,'10','900','90','t',$3,'submitting',1, now() - make_interval(secs => $4))`, [id, dest, 'M' + id, ageSec]);
  const crow = (id: string, status: string, ageSec: number, hash: string | null) => pool.query(
    `INSERT INTO nordstern.deposit_releases (transaction_id,destination,amount_usdc,amount_inr,inr_per_usdc,rate_source,memo,status,attempts,stellar_tx_hash,updated_at)
     VALUES ($1,$2,'10','900','90','t',$3,$4,1,$5, now() - make_interval(secs => $6))`, [id, WALLET, 'M' + id, status, hash, ageSec]);
  const st = async (id: string) => (await pool.query('SELECT status, stellar_tx_hash FROM nordstern.deposit_releases WHERE transaction_id=$1', [id])).rows[0];

  it('a CLASSIC row stuck 40 s is reconciled; a CONTRACT row stuck 40 s is left alone (its transfer may still land) until 90 s', async () => {
    await row('classic', Keypair.random().publicKey(), 40); await crow('contract', 'submitting', 40, 'b'.repeat(64));
    await R.reconcileDepositReleases();
    expect(h.find.mock.calls.length).toBeGreaterThan(0); expect(h.findC).not.toHaveBeenCalled();
    await pool.query("UPDATE nordstern.deposit_releases SET updated_at = now() - interval '100 seconds' WHERE transaction_id='contract'");
    await R.reconcileDepositReleases();
    expect(h.findC).toHaveBeenCalledWith('b'.repeat(64), WALLET, '10');                    // asked about the RECORDED hash
    expect(h.find.mock.calls.every((c) => !String(c[0]).startsWith('C'))).toBe(true);     // never the memo scan for a contract destination
  });
  it('a contract transfer that DID land (recorded hash found on chain) is adopted and NEVER resent', async () => {
    await crow('landed', 'submitting', 120, 'a'.repeat(64)); h.findC.mockResolvedValue({ hash: 'a'.repeat(64) });
    await R.reconcileDepositReleases();
    expect(h.send).not.toHaveBeenCalled(); expect(await st('landed')).toMatchObject({ status: 'completed', stellar_tx_hash: 'a'.repeat(64) });
  });
  it('a recorded hash on a non-submitted row is NOT trusted as landed (it was persisted before the send)', async () => {
    await crow('maybe', 'failed', 120, 'c'.repeat(64)); h.findC.mockResolvedValue(null);
    await R.reconcileDepositReleases();
    expect(h.findC).toHaveBeenCalled();
    expect(h.send).toHaveBeenCalledTimes(1);                                              // not on chain after the stale window → fresh transaction
    expect(h.send.mock.calls[0]![3]).toBeTypeOf('function');                              // …with the persist-before-send hook
  });
  it('the persist-before-send hook records the hash on the release row', async () => {
    await crow('hook', 'failed', 120, null);
    h.send.mockImplementation(async (_d: string, _a: string, _m: string, hook?: (x: string) => Promise<void>) => { await hook?.('d'.repeat(64)); expect((await st('hook')).stellar_tx_hash).toBe('d'.repeat(64)); return 'd'.repeat(64); });
    await R.reconcileDepositReleases();
    expect(await st('hook')).toMatchObject({ status: 'completed', stellar_tx_hash: 'd'.repeat(64) });
  });
  // ── crash at every point of a contract-account settlement ──────────────────────────────────────────────
  it('CRASH before the hash was persisted (nothing could have been sent): re-driven once with a fresh, persisted-before-send transaction', async () => {
    await crow('c0', 'submitting', 120, null);
    await R.reconcileDepositReleases();
    expect(h.findC).not.toHaveBeenCalled();                                                // no hash to ask about
    expect(h.send).toHaveBeenCalledTimes(1); expect(h.send.mock.calls[0]![3]).toBeTypeOf('function');
  });
  it('CRASH after the hash was persisted but BEFORE the submit (the tx never reached the network): fresh send, never a duplicate', async () => {
    await crow('c1', 'submitting', 120, '1'.repeat(64)); h.findC.mockResolvedValue(null);
    await R.reconcileDepositReleases();
    expect(h.findC).toHaveBeenCalledWith('1'.repeat(64), WALLET, '10'); expect(h.send).toHaveBeenCalledTimes(1);
  });
  it('CRASH after the submit, transfer landed (we never saw the confirmation): adopted from the chain, AP completed, NEVER resent', async () => {
    await crow('c2', 'submitting', 120, '2'.repeat(64)); h.findC.mockResolvedValue({ hash: '2'.repeat(64) });
    const P = await import('../platform.js');
    await R.reconcileDepositReleases();
    expect(h.send).not.toHaveBeenCalled(); expect((await st('c2')).status).toBe('completed');
    expect(P.patchTransaction).toHaveBeenCalledWith('c2', expect.objectContaining({ status: 'completed', stellar_transactions: [{ id: '2'.repeat(64) }] }));
  });
  it('CRASH after on-chain confirmation, before the AP was completed (row already "submitted"): the AP is completed, nothing resent', async () => {
    await crow('c3', 'submitted', 120, '3'.repeat(64));
    const P = await import('../platform.js'); (P.patchTransaction as any).mockClear();
    await R.reconcileDepositReleases();
    expect(h.send).not.toHaveBeenCalled(); expect(h.findC).not.toHaveBeenCalled();         // 'submitted' = the hash is authoritative
    expect((await st('c3')).status).toBe('completed'); expect(P.patchTransaction).toHaveBeenCalledWith('c3', expect.objectContaining({ status: 'completed' }));
  });
  it('a transaction that landed but FAILED on chain is not a delivery: the release is re-driven with a fresh transaction', async () => {
    await crow('c4', 'submitting', 120, '4'.repeat(64)); h.findC.mockResolvedValue(null);   // findContractTransfer returns null for a failed tx
    await R.reconcileDepositReleases(); expect(h.send).toHaveBeenCalledTimes(1);
  });

  // ── definitive failure: bounded, visible, operator-resolvable ──────────────────────────────────────────
  const failedRow = (id: string, attempts: number) => pool.query(
    `INSERT INTO nordstern.deposit_releases (transaction_id,destination,amount_usdc,amount_inr,inr_per_usdc,rate_source,memo,status,attempts,stellar_tx_hash,updated_at)
     VALUES ($1,$2,'10','900','90','t',$3,'failed',$4,$5, now() - interval '200 seconds')`, [id, WALLET, 'M' + id, attempts, 'a1'.repeat(32)]);
  const auditActions = async () => (await pool.query('SELECT action, actor FROM nordstern.audit_logs ORDER BY seq')).rows.map((r) => r.action);
  it('after the attempt budget is exhausted: NO more sends, status needs_review, the customer\'s AP transaction says so, an audit record exists', async () => {
    await pool.query('TRUNCATE nordstern.audit_logs'); await failedRow('x1', 5);
    const P = await import('../platform.js'); (P.patchTransaction as any).mockClear();
    await R.reconcileDepositReleases(); await R.reconcileDepositReleases();                 // idempotent across ticks
    expect(h.send).not.toHaveBeenCalled();
    expect((await st('x1')).status).toBe('needs_review');
    expect(P.patchTransaction).toHaveBeenCalledWith('x1', expect.objectContaining({ status: 'error', message: expect.stringMatching(/alerted|refund/i) }));
    expect((await auditActions()).filter((a) => a === 'deposit.release.needs_review')).toHaveLength(1);
    expect((await R.listDepositReviews()).map((r) => r.transactionId)).toContain('x1');
  });
  it('operator re-drive: needs owner/admin, a reason and a note; audited; the budget is restored and delivery completes', async () => {
    await pool.query('TRUNCATE nordstern.audit_logs'); await failedRow('x2', 5); await R.reconcileDepositReleases();
    await expect(R.redriveRelease('x2', { actor: { id: 'm', role: 'member' }, reason: 'fixed', note: 'deployed the asset contract' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(R.redriveRelease('x2', { actor: { id: 'o', role: 'owner' }, reason: 'fixed', note: 'short' })).rejects.toMatchObject({ code: 'invalid' });
    expect(h.send).not.toHaveBeenCalled();
    h.send.mockResolvedValue('b'.repeat(64)); h.findC.mockResolvedValue(null);
    const out = await R.redriveRelease('x2', { actor: { id: 'o', role: 'owner' }, reason: 'cause_fixed', note: 'deployed the asset contract and funded the treasury' });
    expect(out.kind).toBe('released'); expect((await st('x2')).status).toBe('completed'); expect(h.send).toHaveBeenCalledTimes(1);
    expect(await auditActions()).toContain('deposit.release.redrive');
    await expect(R.redriveRelease('x2', { actor: { id: 'o', role: 'owner' }, reason: 'again', note: 'trying to double send it' })).rejects.toMatchObject({ code: 'not_open' });
  });
  it('re-drive adopts a transfer that actually landed instead of sending again', async () => {
    await failedRow('x3', 5); await R.reconcileDepositReleases();
    h.findC.mockResolvedValue({ hash: 'a1'.repeat(32) });
    const out = await R.redriveRelease('x3', { actor: { id: 'o', role: 'admin' }, reason: 'checked', note: 'it did land, verified on a block explorer' });
    expect(out).toEqual({ kind: 'released', hash: 'a1'.repeat(32) }); expect(h.send).not.toHaveBeenCalled();
  });
  it('an UNCONFIRMED send is not surfaced as a failure: the release stays recoverable and no AP error is raised', async () => {
    await crow('unconf', 'failed', 120, null);
    h.send.mockRejectedValue(new Real.UnconfirmedTransferError('9'.repeat(64), 'status lookup failed'));
    const out = await R.executeRelease({ transactionId: 'unconf', destination: WALLET, usdcAmount: '10', inrAmount: '900', inrPerUsdc: '90', rateSource: 't', memo: 'Munconf' }, { afterStale: true });
    expect(out).toEqual({ kind: 'in_flight' });
    expect((await st('unconf')).status).toBe('failed');
  });
  it('a lookup error is NOT read as "not on chain": nothing is resent', async () => {
    await crow('err', 'submitting', 120, 'e'.repeat(64)); h.findC.mockRejectedValue(new Error('horizon down'));
    await R.reconcileDepositReleases();
    expect(h.send).not.toHaveBeenCalled(); expect((await st('err')).status).toBe('submitting');
  });
  it('a user-triggered retry within the deadline of a previous contract send does not send a second transfer', async () => {
    await crow('retry', 'failed', 10, 'f'.repeat(64));                                    // failed 10 s ago, hash recorded, not on chain (yet)
    const out = await R.executeRelease({ transactionId: 'retry', destination: WALLET, usdcAmount: '10', inrAmount: '900', inrPerUsdc: '90', rateSource: 't', memo: 'Mretry' });
    expect(out).toEqual({ kind: 'in_flight' }); expect(h.send).not.toHaveBeenCalled();
  });
});
