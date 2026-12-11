import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { runner } from 'node-pg-migrate';
import pg from 'pg';

// "Existing aggregator database adopts the new migration" — the upgrade path production hits.
describe('migration upgrade on an EXISTING database', () => {
  it('keeps pre-existing anchors/quotes and backfills network + quote defaults', async () => {
    const c = await new PostgreSqlContainer('postgres:15').start();
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
    const run = (count: number) => runner({ databaseUrl: c.getConnectionUri(), dir, direction: 'up', count, migrationsTable: 'pgmigrations', log: () => {} });
    const pool = new pg.Pool({ connectionString: c.getConnectionUri() });
    try {
      await run(1); // baseline only = what existing deployments have today
      await pool.query(`INSERT INTO aggregator.anchors (id,name,domain,api_url,capabilities) VALUES ('old','Old','old.example.com','http://business-server-old:3000','{"supportedAssets":["USDC"]}')`);
      await pool.query(`INSERT INTO aggregator.quotes (fiat_amount,fiat_currency,dest_asset,payment_rail,fx_rate,estimated_fees,settlement_est_mins,anchor_id,expires_at)
        VALUES (100,'INR','USDC','UPI',88.5,0,5,'old', now() + interval '5 min')`);
      await run(Infinity as number); // the new migration(s)
      const a = await pool.query(`SELECT network FROM aggregator.anchors WHERE id='old'`);
      expect(a.rows[0].network).toBe('testnet');
      const q = await pool.query(`SELECT side, asset_amount, dest_asset_issuer FROM aggregator.quotes`);
      expect(q.rows[0]).toEqual({ side: 'buy', asset_amount: null, dest_asset_issuer: null });
      await run(Infinity as number); // idempotent re-run is a no-op
    } finally { await pool.end(); await c.stop(); }
  });
});
