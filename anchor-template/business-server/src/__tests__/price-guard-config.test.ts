import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from './_harness.js';

vi.mock('../adapters/index.js', () => ({ rate: { quote: vi.fn() }, kyc: {}, deposit: {}, payout: {} }));

// R7: the operator-configurable guard policy: bounded, role-gated, reasoned, audited, runtime-effective, fail-safe.
let tdb: TestDb; let pool: Pool; let C: typeof import('../priceGuardConfig.js');
const OWNER = { id: 'op-1', role: 'owner' };
const why = { reason: 'calibration', note: 'tightening after a week of advisory data' };
const audit = async () => (await pool.query('SELECT action, detail, actor FROM nordstern.audit_logs ORDER BY seq')).rows;

beforeAll(async () => { tdb = await startTestDb(); pool = tdb.pool; C = await import('../priceGuardConfig.js'); }, 180_000);
afterAll(async () => { await tdb?.stop(); });
beforeEach(async () => { await pool.query("TRUNCATE nordstern.audit_logs; DELETE FROM nordstern.anchor_settings WHERE key='price_guard'"); C._resetOverrides(); });

describe('validation (bounds are code, not configuration)', () => {
  it('starts from the environment defaults: advisory, 100/300 bps, 600 s', () => {
    expect(C.currentPolicy()).toMatchObject({ mode: 'advisory', warnBps: 100, blockBps: 300, staleSec: 600 });
  });
  it.each([
    ['staleSec above 10 minutes (the hard rule)', { staleSec: 601 }], ['staleSec absurd', { staleSec: 86_400 }], ['staleSec below minimum', { staleSec: 30 }],
    ['warn >= block', { warnBps: 400 }], ['block <= warn', { blockBps: 100 }], ['depeg warn >= block', { depegWarnBps: 500 }],
    ['negative', { warnBps: -5 }], ['fractional', { warnBps: 10.5 }], ['string', { warnBps: '100' }], ['NaN', { warnBps: NaN }], ['Infinity', { blockBps: Infinity }],
    ['unknown mode', { mode: 'yolo' }], ['unknown setting', { reference: 'x' }], ['block above max', { blockBps: 9999 }],
  ])('rejects %s', (_n, input) => { expect(() => C.validateOverrides(input)).toThrowError(C.ConfigError); });
  it('accepts values inside the bounds, including the exact limits', () => {
    expect(C.validateOverrides({ staleSec: 600, warnBps: 10, blockBps: 5000, mode: 'enforce' })).toEqual({ staleSec: 600, warnBps: 10, blockBps: 5000, mode: 'enforce' });
  });
});

describe('saving: owner/admin only, reasoned, audited, atomic', () => {
  it('applies immediately (no restart), persists, and writes a before→after audit record', async () => {
    const p = await C.savePolicy({ mode: 'enforce', blockBps: 250 }, { ...why, actor: OWNER });
    expect(p).toMatchObject({ mode: 'enforce', blockBps: 250, warnBps: 100 });
    expect(C.currentPolicy().mode).toBe('enforce');
    const [a] = await audit();
    expect(a).toMatchObject({ action: 'price_guard.config', actor: 'op-1' });
    expect(a.detail).toMatch(/mode: advisory → enforce; blockBps: 300 → 250 reason=calibration note=.*role=owner/);
    expect(JSON.parse((await pool.query("SELECT value FROM nordstern.anchor_settings WHERE key='price_guard'")).rows[0].value)).toEqual({ mode: 'enforce', blockBps: 250 });
  });
  it('a restart picks the saved policy up again (stored in the database)', async () => {
    await C.savePolicy({ mode: 'enforce' }, { ...why, actor: OWNER });
    C._resetOverrides(); expect(C.currentPolicy().mode).toBe('advisory');        // "fresh process"
    await C.refreshPolicy(); expect(C.currentPolicy().mode).toBe('enforce');
  });
  it.each([['member'], ['billing'], ['none'], ['']])('role %j cannot change it; nothing is written or audited', async (role) => {
    await expect(C.savePolicy({ mode: 'enforce' }, { ...why, actor: { id: 'x', role } })).rejects.toMatchObject({ code: 'forbidden' });
    expect(C.currentPolicy().mode).toBe('advisory'); expect(await audit()).toHaveLength(0);
  });
  it.each([['no reason', { reason: undefined }], ['bad reason', { reason: 'because' }], ['no note', { note: undefined }], ['short note', { note: 'ok' }]])('%s → rejected', async (_n, o) => {
    await expect(C.savePolicy({ mode: 'enforce' }, { ...why, ...o, actor: OWNER })).rejects.toMatchObject({ code: 'invalid' });
    expect(await audit()).toHaveLength(0);
  });
  it('an empty or invalid change writes nothing', async () => {
    await expect(C.savePolicy({}, { ...why, actor: OWNER })).rejects.toMatchObject({ code: 'invalid' });
    await expect(C.savePolicy({ staleSec: 3600 }, { ...why, actor: OWNER })).rejects.toMatchObject({ code: 'invalid' });
    expect(await audit()).toHaveLength(0); expect((await pool.query("SELECT 1 FROM nordstern.anchor_settings WHERE key='price_guard'")).rows).toHaveLength(0);
  });
  it('successive saves merge (changing one threshold keeps the others)', async () => {
    await C.savePolicy({ mode: 'enforce' }, { ...why, actor: OWNER }); await C.savePolicy({ warnBps: 50 }, { ...why, actor: { id: 'a', role: 'admin' } });
    expect(C.currentPolicy()).toMatchObject({ mode: 'enforce', warnBps: 50 });
  });
});

describe('fail-safe', () => {
  it.each([['not JSON', 'not json{'], ['out of bounds', JSON.stringify({ staleSec: 99999 })], ['unknown key', JSON.stringify({ evil: 1 })], ['wrong type', JSON.stringify({ mode: 7 })]])('corrupt stored config (%s) is ignored: env defaults apply, never the bad value', async (_n, value) => {
    await pool.query("INSERT INTO nordstern.anchor_settings (key, value) VALUES ('price_guard', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [value]);
    await C.refreshPolicy();
    expect(C.currentPolicy()).toMatchObject({ mode: 'advisory', staleSec: 600, blockBps: 300 });
  });
});

describe('the policy is read at assessment time (no restart needed)', () => {
  it('a PriceGuard given the live policy function changes behaviour the moment the policy changes', async () => {
    const { PriceGuard } = await import('../reflector/service.js');
    const ref = { ok: true as const, price: { source: 'reflector', network: 'mainnet', inrPerUsdc: '92.727511', inrUsd: '0.0107', usdcUsd: '1.0003', asOf: new Date(Date.now() - 60_000).toISOString(), ageSeconds: 60, contracts: { fx: 'F', cexdex: 'C' } } };
    const g = new PriceGuard({ policy: C.currentPolicy, reader: { inrPerUsdc: async () => ref as never }, applicable: () => true, anchorNetwork: 'mainnet' });
    const q = { inrPerUsdc: '88.50', source: 'cmc', asOf: new Date().toISOString() };
    expect((await g.assess(q)).verdict).toMatchObject({ status: 'block', blocked: false, mode: 'advisory' });
    await C.savePolicy({ mode: 'enforce' }, { ...why, actor: OWNER });
    expect((await g.assess(q)).verdict).toMatchObject({ status: 'block', blocked: true, mode: 'enforce' });
    await C.savePolicy({ mode: 'off' }, { ...why, actor: OWNER });
    expect((await g.assess(q)).verdict).toMatchObject({ status: 'off', blocked: false });
  });
});
