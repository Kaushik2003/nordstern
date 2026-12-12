import crypto from 'node:crypto';
import { pool } from '../db.js';

// ─── Shared provider-call budget ───────────────────────────────────────────────────────────────────────────────────────────
// Every request to the payment provider (customer routes AND the background reconciler) passes through `take()` first. The counter lives in Postgres,
// so N instances that share an API credential and a database share ONE allowance, and a restart does not reset it.
// Two classes: 'read' (parse, quote, polling, listing) is throttled; 'write' (create user, order, verify, ...) has its own allowance so that
// background polling can never starve a money-critical write, and a refused write was NOT sent (safe to retry later).
// If several DATABASES use the same credential (several anchors sharing one tenant key), set QRPAY_CREDENTIAL_SHARERS to their number: each gets an equal share.
// Defaults: reads 50/min + writes 30/min per credential = at most 4,800 requests/hour, under the provider's 5,000/hour production-key budget.

export type BudgetClass = 'read' | 'write';
export interface ProviderBudget { take(cls: BudgetClass): Promise<number> }      // 0 = allowed, else seconds until the next window

const envNum = (k: string, d: number) => { const n = Number(process.env[k]); return process.env[k] && Number.isFinite(n) && n > 0 ? n : d; };
export interface BudgetLimits { readsPerMin: number; writesPerMin: number; sharers: number }
export const budgetLimitsFromEnv = (): BudgetLimits => ({ readsPerMin: envNum('QRPAY_PROVIDER_READS_PER_MIN', 50), writesPerMin: envNum('QRPAY_PROVIDER_WRITES_PER_MIN', 30), sharers: Math.max(1, Math.floor(envNum('QRPAY_CREDENTIAL_SHARERS', 1))) });
/** A stable, non-reversible tag for the credential (so the DB never holds it). */
export const credentialScope = (provider: string, apiKey: string) => `${provider}:${crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16)}`;

export class PgProviderBudget implements ProviderBudget {
  constructor(private scope: string, private limits: BudgetLimits = budgetLimitsFromEnv(), private now: () => number = Date.now) {}
  private limitFor(cls: BudgetClass) { return Math.max(1, Math.floor((cls === 'read' ? this.limits.readsPerMin : this.limits.writesPerMin) / this.limits.sharers)); }
  async take(cls: BudgetClass): Promise<number> {
    const t = this.now(); const bucket = Math.floor(t / 60_000);
    // Atomic: increments only while below the limit; no row returned = refused. Safe under any concurrency, across processes.
    const r = await pool.query(
      `INSERT INTO nordstern.provider_budget (scope, class, bucket, n) VALUES ($1,$2,$3,1)
       ON CONFLICT (scope, class, bucket) DO UPDATE SET n = nordstern.provider_budget.n + 1 WHERE nordstern.provider_budget.n < $4 RETURNING n`,
      [this.scope, cls, bucket, this.limitFor(cls)]);
    if (r.rowCount) { if (Math.random() < 0.01) void pool.query('DELETE FROM nordstern.provider_budget WHERE bucket < $1', [bucket - 5]).catch(() => {}); return 0; }
    return Math.max(1, Math.ceil(((bucket + 1) * 60_000 - t) / 1000));
  }
}
