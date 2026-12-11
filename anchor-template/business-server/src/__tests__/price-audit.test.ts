import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import path from 'node:path';
import { runner } from 'node-pg-migrate';
import { startTestDb, type TestDb } from './_harness.js';

// R5: upgrade safety (a database that already holds pre-R5 money rows) + the audit listing.
describe('R5 migration upgrades an existing database without touching its data', () => {
  it('pre-R5 deposit orders and withdrawal quotes survive intact; new columns are NULL; new rows can carry audit', async () => {
    const c = await new PostgreSqlContainer('postgres:15').start();
    try {
      const url = c.getConnectionUri();
      const dir = path.resolve(import.meta.dirname, '../../migrations');
      const migrate = (count: number) => runner({ databaseUrl: url, dir, direction: 'up', count, migrationsSchema: 'nordstern', createMigrationsSchema: true, migrationsTable: 'pgmigrations', log: () => {} });
      await migrate(6);                                                       // everything up to (and including) the treasury ledger
      const { Pool: PgPool } = await import('pg'); const pool = new PgPool({ connectionString: url });
      await pool.query(`INSERT INTO nordstern.razorpay_payments (transaction_id, order_id, amount_usdc, amount_inr, amount_paise, inr_per_usdc, rate_source, status, account, destination)
                        VALUES ('d-old','order_old','10','927.20',92720,'92.72','cmc','paid','GA','GD')`);
      await pool.query(`INSERT INTO nordstern.withdrawal_quotes (transaction_id, amount_usdc, inr_per_usdc, gross_inr, fee_inr, amount_inr, rate_source, memo, expires_at, reference_inr_per_usdc, guard_status)
                        VALUES ('w-old','10','92.72','927.20','0.00','927.20','cmc','OLDMEMO1', now() + interval '1 hour', '92.7', 'ok')`);
      await migrate(Infinity as unknown as number);                           // R5 (and anything after)
      const dep = (await pool.query("SELECT * FROM nordstern.razorpay_payments WHERE transaction_id='d-old'")).rows[0];
      expect(dep).toMatchObject({ order_id: 'order_old', amount_inr: '927.20', status: 'paid', reference_inr_per_usdc: null, guard_status: null, deviation_bps: null });
      const wq = (await pool.query("SELECT * FROM nordstern.withdrawal_quotes WHERE transaction_id='w-old'")).rows[0];
      expect(wq).toMatchObject({ amount_inr: '927.20', reference_inr_per_usdc: '92.7', guard_status: 'ok', reference_as_of: null });
      await expect(pool.query("UPDATE nordstern.withdrawal_quotes SET amount_inr='1.00'")).rejects.toThrow(/immutable/);   // still immutable after the upgrade
      await pool.end();
    } finally { await c.stop(); }
  }, 180_000);
});

describe('GET /admin/price-audit data', () => {
  let tdb: TestDb; let pool: Pool; let A: typeof import('../priceAudit.js');
  beforeAll(async () => { tdb = await startTestDb(); pool = tdb.pool; A = await import('../priceAudit.js'); }, 180_000);
  afterAll(async () => { await tdb?.stop(); });
  beforeEach(async () => { await pool.query('TRUNCATE nordstern.razorpay_payments, nordstern.withdrawal_quotes CASCADE'); });
  it('lists deposit orders and withdrawal quotes together, newest first, with reference/deviation/guard', async () => {
    await pool.query(`INSERT INTO nordstern.razorpay_payments (transaction_id, order_id, amount_usdc, amount_inr, amount_paise, inr_per_usdc, rate_source, status, account, destination, updated_at, reference_inr_per_usdc, reference_as_of, deviation_bps, guard_status, guard_mode)
                      VALUES ('d1','o1','10','927.20',92720,'92.72','cmc','created','GA','GD', now() - interval '2 minutes','92.727511', now() - interval '3 minutes', 0.8, 'ok','advisory')`);
    await pool.query(`INSERT INTO nordstern.withdrawal_quotes (transaction_id, amount_usdc, inr_per_usdc, gross_inr, fee_inr, amount_inr, rate_source, memo, expires_at, reference_inr_per_usdc, deviation_bps, guard_status, guard_mode)
                      VALUES ('w1','5','88.50','442.50','0.00','442.50','cmc','M1', now() + interval '10 minutes','92.727511', 459.2, 'block','advisory')`);
    const rows = await A.listPriceAudit();
    expect(rows.map((r) => [r.kind, r.transactionId])).toEqual([['withdrawal', 'w1'], ['deposit', 'd1']]);
    expect(rows[0]).toMatchObject({ deviationBps: 459.2, guardStatus: 'block', guardMode: 'advisory', referenceInrPerUsdc: '92.727511' });
    expect(rows[1]).toMatchObject({ deviationBps: 0.8, guardStatus: 'ok' });
  });
  it('clamps the limit', async () => { expect(await A.listPriceAudit(-5)).toEqual([]); expect(await A.listPriceAudit(10_000)).toEqual([]); });
});
