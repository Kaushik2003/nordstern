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

/** How the guard has been judging locked rates lately (monitoring). `none` = no reference was consulted. */
export async function priceAuditSummary(hours = 24): Promise<{ hours: number; total: number; byStatus: Record<string, number>; maxDeviationBps: number | null }> {
  const h = Math.min(Math.max(Math.trunc(hours) || 24, 1), 24 * 30);
  const { rows } = await pool.query(
    `SELECT COALESCE(guard_status,'none') AS status, count(*)::int AS n, max(deviation_bps) AS maxdev FROM (
       SELECT guard_status, deviation_bps FROM nordstern.razorpay_payments WHERE updated_at > now() - make_interval(hours => $1)
       UNION ALL
       SELECT guard_status, deviation_bps FROM nordstern.withdrawal_quotes WHERE locked_at > now() - make_interval(hours => $1)
     ) a GROUP BY 1`, [h]);
  const byStatus: Record<string, number> = {}; let total = 0; let max: number | null = null;
  for (const r of rows) { byStatus[r.status] = r.n; total += r.n; if (r.maxdev !== null && (max === null || Number(r.maxdev) > max)) max = Number(r.maxdev); }
  return { hours: h, total, byStatus, maxDeviationBps: max };
}
