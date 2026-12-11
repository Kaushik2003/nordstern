import { pool } from './db.js';

// Read-only view of what the independent price reference said when each customer-facing rate was locked: deposit
// orders and withdrawal quotes, newest first. Audit/monitoring only — nothing here prices anything.
export interface PriceAuditRow {
  kind: 'deposit' | 'withdrawal'; transactionId: string; at: string; inrPerUsdc: string; rateSource: string | null;
  referenceInrPerUsdc: string | null; referenceAsOf: string | null; deviationBps: number | null; guardStatus: string | null; guardMode: string | null;
}

export async function listPriceAudit(limit = 100): Promise<PriceAuditRow[]> {
  const n = Math.min(Math.max(Math.trunc(limit) || 100, 1), 500);
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT 'deposit'::text AS kind, transaction_id, updated_at AS at, inr_per_usdc, rate_source,
              reference_inr_per_usdc, reference_as_of, deviation_bps, guard_status, guard_mode
         FROM nordstern.razorpay_payments
       UNION ALL
       SELECT 'withdrawal', transaction_id, locked_at, inr_per_usdc, rate_source,
              reference_inr_per_usdc, reference_as_of, deviation_bps, guard_status, guard_mode
         FROM nordstern.withdrawal_quotes
     ) a ORDER BY at DESC LIMIT $1`, [n]);
  return rows.map((r) => ({
    kind: r.kind, transactionId: r.transaction_id, at: new Date(r.at).toISOString(), inrPerUsdc: r.inr_per_usdc, rateSource: r.rate_source,
    referenceInrPerUsdc: r.reference_inr_per_usdc, referenceAsOf: r.reference_as_of ? new Date(r.reference_as_of).toISOString() : null,
    deviationBps: r.deviation_bps === null ? null : Number(r.deviation_bps), guardStatus: r.guard_status, guardMode: r.guard_mode,
  }));
}
