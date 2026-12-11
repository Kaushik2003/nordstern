import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from './_harness.js';

// A fiat refund and an on-chain delivery must be MUTUALLY EXCLUSIVE, whichever happens first, including concurrently.
const h = vi.hoisted(() => ({ find: vi.fn(), findC: vi.fn(), send: vi.fn(), reserve: vi.fn() }));
vi.mock('../stellar.js', async (orig) => ({ ...(await orig<typeof import('../stellar.js')>()), findTreasuryPayment: h.find, findContractTransfer: h.findC, sendUsdc: h.send, assertTreasuryReserve: h.reserve }));
vi.mock('../platform.js', () => ({ patchTransaction: vi.fn(async () => {}), fetchTransaction: vi.fn(async () => ({ status: 'pending_anchor' })), listTransactions: vi.fn(async () => []) }));

const WALLET = StrKey.encodeContract(Buffer.alloc(32, 5)); const G = Keypair.random().publicKey();
const OWNER = { id: 'op', role: 'owner' }; const why = { reason: 'customer_requested', note: 'customer asked for their money back' };
let tdb: TestDb; let pool: Pool; let R: typeof import('../releases.js');
const params = (id: string, dest = G) => ({ transactionId: id, destination: dest, usdcAmount: '10', inrAmount: '900', inrPerUsdc: '90', rateSource: 't', memo: 'M' + id });
const row = (id: string, status: string, ageSec: number, dest = G, hash: string | null = null) => pool.query(
  `INSERT INTO nordstern.deposit_releases (transaction_id,destination,amount_usdc,amount_inr,inr_per_usdc,rate_source,memo,status,attempts,stellar_tx_hash,updated_at)
   VALUES ($1,$2,'10','900','90','t',$3,$4,1,$5, now() - make_interval(secs => $6))`, [id, dest, 'M' + id, status, hash, ageSec]);
const st = async (id: string) => (await pool.query('SELECT status FROM nordstern.deposit_releases WHERE transaction_id=$1', [id])).rows[0]?.status;
const refunded = async (id: string) => (await pool.query('SELECT 1 FROM nordstern.deposit_refunds WHERE transaction_id=$1', [id])).rows.length > 0;

beforeAll(async () => { tdb = await startTestDb(); pool = tdb.pool; R = await import('../releases.js'); }, 180_000);
afterAll(async () => { await tdb?.stop(); });
beforeEach(async () => { await pool.query('TRUNCATE nordstern.deposit_releases, nordstern.deposit_refunds, nordstern.audit_logs'); for (const m of Object.values(h)) m.mockReset(); h.find.mockResolvedValue(null); h.findC.mockResolvedValue(null); h.send.mockResolvedValue('a'.repeat(64)); });

describe('refund first → delivery is impossible afterwards', () => {
  it('a refund for a deposit that never started a release blocks every later delivery path (claim, retry, reconciler, re-drive)', async () => {
    expect(await R.refundDeposit('d1', { actor: OWNER, ...why })).toEqual({ alreadyRefunded: false });
    expect(await R.executeRelease(params('d1'))).toEqual({ kind: 'in_flight' });
    await row('d2', 'failed', 500); await R.refundDeposit('d2', { actor: OWNER, ...why });
    await R.reconcileDepositReleases();
    expect(await R.executeRelease(params('d2'), { afterStale: true })).toEqual({ kind: 'in_flight' });
    await expect(R.redriveRelease('d2', { actor: OWNER, reason: 'x', note: 'trying to deliver a refunded deposit' })).rejects.toMatchObject({ code: 'not_open' });
    expect(h.send).not.toHaveBeenCalled(); expect(await st('d2')).toBe('refunded');
  });
  it('a needs_review deposit can be refunded and then can never be re-driven', async () => {
    await row('d3', 'needs_review', 900); await R.refundDeposit('d3', { actor: OWNER, ...why });
    await expect(R.redriveRelease('d3', { actor: OWNER, reason: 'x', note: 'attempt to deliver after refund' })).rejects.toThrow(/refunded/);
    expect(h.send).not.toHaveBeenCalled();
  });
  it('idempotent, authorised, reasoned and audited', async () => {
    await expect(R.refundDeposit('d4', { actor: { id: 'm', role: 'member' }, ...why })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(R.refundDeposit('d4', { actor: OWNER, reason: '', note: 'a long enough note here' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(R.refundDeposit('d4', { actor: OWNER, reason: 'x', note: 'short' })).rejects.toMatchObject({ code: 'invalid' });
    expect(await refunded('d4')).toBe(false);
    await R.refundDeposit('d4', { actor: OWNER, ...why });
    expect(await R.refundDeposit('d4', { actor: OWNER, ...why })).toEqual({ alreadyRefunded: true });
    expect((await pool.query("SELECT action FROM nordstern.audit_logs")).rows.map((r) => r.action)).toEqual(['deposit.refund.authorised']);
  });
});

describe('delivery first (or possibly landed) → the refund is refused', () => {
  it.each(['completed', 'submitted'])('a %s delivery cannot be refunded', async (status) => {
    await row('e1', status, 500, G, 'b'.repeat(64));
    await expect(R.refundDeposit('e1', { actor: OWNER, ...why })).rejects.toMatchObject({ code: 'delivered' });
    expect(await refunded('e1')).toBe(false); expect(await st('e1')).toBe(status);
  });
  it('a delivery still in flight (fresh submitting row) cannot be refunded yet', async () => {
    await row('e2', 'submitting', 3); await expect(R.refundDeposit('e2', { actor: OWNER, ...why })).rejects.toMatchObject({ code: 'in_flight' });
  });
  it('an unsettled classic row whose transfer DID land on-chain (found by memo) is not refundable', async () => {
    await row('e3', 'needs_review', 900); h.find.mockResolvedValue({ hash: 'c'.repeat(64) });
    await expect(R.refundDeposit('e3', { actor: OWNER, ...why })).rejects.toMatchObject({ code: 'delivered' }); expect(await refunded('e3')).toBe(false);
  });
  it('a contract-account transfer that landed (by its recorded hash) is not refundable', async () => {
    await row('e4', 'failed', 900, WALLET, 'd'.repeat(64)); h.findC.mockResolvedValue({ hash: 'd'.repeat(64) });
    await expect(R.refundDeposit('e4', { actor: OWNER, ...why })).rejects.toMatchObject({ code: 'delivered' });
  });
  it('a recorded contract transfer that may still land (inside its 30 s deadline) is not refundable yet', async () => {
    await row('e5', 'failed', 20, WALLET, 'e'.repeat(64));
    await expect(R.refundDeposit('e5', { actor: OWNER, ...why })).rejects.toMatchObject({ code: 'in_flight' });
  });
  it('WHEN THE CHAIN CANNOT BE CONSULTED the refund is refused (unsure → no refund)', async () => {
    await row('e6', 'needs_review', 900, WALLET, 'f'.repeat(64)); h.findC.mockRejectedValue(new Error('horizon down'));
    await expect(R.refundDeposit('e6', { actor: OWNER, ...why })).rejects.toMatchObject({ code: 'unverifiable' });
    await row('e7', 'needs_review', 900); h.find.mockRejectedValue(new Error('horizon down'));
    await expect(R.refundDeposit('e7', { actor: OWNER, ...why })).rejects.toMatchObject({ code: 'unverifiable' });
    expect(await refunded('e6') || await refunded('e7')).toBe(false);
  });
  it('proven not delivered (contract: hash not on chain past its deadline; classic: no memo match) → refund allowed', async () => {
    await row('e8', 'failed', 900, WALLET, '9'.repeat(64)); await R.refundDeposit('e8', { actor: OWNER, ...why }); expect(await st('e8')).toBe('refunded');
    await row('e9', 'needs_review', 900); await R.refundDeposit('e9', { actor: OWNER, ...why }); expect(await st('e9')).toBe('refunded');
  });
});

describe('concurrency: refund vs delivery, never both', () => {
  it('50 races of refundDeposit against executeRelease: the winners are mutually exclusive every time', async () => {
    let both = 0, delivered = 0, refundedN = 0;
    for (let i = 0; i < 50; i++) {
      const id = `race${i}`; h.send.mockClear();
      const [rf, rl] = await Promise.allSettled([R.refundDeposit(id, { actor: OWNER, ...why }), R.executeRelease(params(id))]);
      const sent = h.send.mock.calls.length > 0; const didRefund = rf.status === 'fulfilled';
      if (sent && didRefund) both++; if (sent) delivered++; if (didRefund) refundedN++;
      void rl;
    }
    expect(both).toBe(0);
    expect(delivered + refundedN).toBeGreaterThanOrEqual(50);          // every deposit ended in exactly one of the two outcomes
    expect(delivered).toBeGreaterThan(0); expect(refundedN).toBeGreaterThan(0);   // both orders actually occurred in the run
  });
});
