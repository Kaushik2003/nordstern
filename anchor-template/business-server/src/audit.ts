import crypto from 'crypto';
import type { PoolClient } from 'pg';
import { pool } from './db.js';

// Tamper-evident audit trail (hash chained). Pass `client` to write INSIDE the caller's transaction so a decision and its
// audit record commit or roll back together. Serialised by an advisory lock so concurrent writers can't fork the chain.
export async function writeAudit(action: string, detail: string, actor: string, client?: PoolClient): Promise<void> {
  const c = client ?? (await pool.connect());
  try {
    if (!client) await c.query('BEGIN');
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('nordstern.audit_logs'))`);
    const { rows } = await c.query('SELECT hash FROM nordstern.audit_logs ORDER BY seq DESC LIMIT 1');
    const prevHash = rows[0]?.hash ?? '0000000000000000';
    const hash = crypto.createHash('sha256').update(prevHash + action + detail + actor + String(Date.now())).digest('hex').slice(0, 16);
    await c.query('INSERT INTO nordstern.audit_logs (action, detail, actor, hash, prev_hash) VALUES ($1,$2,$3,$4,$5)', [action, detail, actor, hash, prevHash]);
    if (!client) await c.query('COMMIT');
  } catch (e) {
    if (!client) await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    if (!client) c.release();
  }
}
