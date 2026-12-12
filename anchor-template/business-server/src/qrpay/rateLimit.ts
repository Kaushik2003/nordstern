import type { NextFunction, Request, Response } from 'express';

// ─── Provider-facing rate limits for the QR-payment HTTP surface ─────────────────────────────────────────────────────────────
// Several customer routes call the payment provider (parse, create, refresh, submit's follow-up polling). Without a cap one customer (or a script behind
// a stolen session) could burn the whole tenant's provider budget (production key: 5,000 requests/hour) or trip the provider's per-user velocity limit.
// Sliding windows, in memory, PER INSTANCE: with N instances set the global budget to (tenant budget / N). The money-safety limits (orders per minute)
// live in Postgres under a lock (service.ts) and do not depend on this file.

const envNum = (k: string, d: number) => { const n = Number(process.env[k]); return process.env[k] && Number.isFinite(n) && n > 0 ? n : d; };

export interface Limits { parsePerMin: number; createPerMin: number; refreshPerMin: number; submitPerMin: number; readPerMin: number; customerProviderPerMin: number; globalProviderPerMin: number }
export const limitsFromEnv = (): Limits => ({
  parsePerMin: envNum('QRPAY_RL_PARSE_PER_MIN', 10), createPerMin: envNum('QRPAY_RL_CREATE_PER_MIN', 6), refreshPerMin: envNum('QRPAY_RL_REFRESH_PER_MIN', 40),
  submitPerMin: envNum('QRPAY_RL_SUBMIT_PER_MIN', 10), readPerMin: envNum('QRPAY_RL_READ_PER_MIN', 120),
  /** Every route that calls the provider, per customer. */
  customerProviderPerMin: envNum('QRPAY_RL_CUSTOMER_PROVIDER_PER_MIN', 40),
  /** Every provider-calling request on this instance (60/min = 3,600/h, under the 5,000/h production-key budget). */
  globalProviderPerMin: envNum('QRPAY_RL_GLOBAL_PROVIDER_PER_MIN', 60),
});

export class SlidingWindow {
  private hits = new Map<string, number[]>();
  constructor(private limit: number, private windowMs = 60_000, private now: () => number = Date.now) {}
  /** Record a hit; returns 0 if allowed, else the seconds until the oldest hit leaves the window. */
  take(key: string): number {
    const t = this.now(); const arr = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (arr.length >= this.limit) { this.hits.set(key, arr); return Math.max(1, Math.ceil((arr[0]! + this.windowMs - t) / 1000)); }
    arr.push(t); this.hits.set(key, arr);
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.windowMs)) this.hits.delete(k);   // bounded memory
    return 0;
  }
}

export type Scope = 'parse' | 'create' | 'refresh' | 'submit' | 'read';
/** Builds the middleware set. `now` is injectable for tests. */
export function makeRateLimits(l: Limits = limitsFromEnv(), now: () => number = Date.now) {
  const per: Record<Scope, SlidingWindow> = { parse: new SlidingWindow(l.parsePerMin, 60_000, now), create: new SlidingWindow(l.createPerMin, 60_000, now), refresh: new SlidingWindow(l.refreshPerMin, 60_000, now), submit: new SlidingWindow(l.submitPerMin, 60_000, now), read: new SlidingWindow(l.readPerMin, 60_000, now) };
  const customerProvider = new SlidingWindow(l.customerProviderPerMin, 60_000, now); const globalProvider = new SlidingWindow(l.globalProviderPerMin, 60_000, now);
  const callsProvider = new Set<Scope>(['parse', 'create', 'refresh']);
  const refuse = (res: Response, retry: number, why: string) => { res.setHeader('Retry-After', String(retry)); res.status(429).json({ error: `Too many requests (${why}). Try again in ${retry}s.`, code: 'rate_limited', retryAfterSec: retry }); };
  return (scope: Scope) => (req: Request, res: Response, next: NextFunction) => {
    const who = (req as Request & { customerId?: string }).customerId ?? req.ip ?? 'anon';
    let retry = per[scope].take(`${scope}:${who}`); if (retry) return refuse(res, retry, scope);
    if (callsProvider.has(scope)) {
      retry = customerProvider.take(who); if (retry) return refuse(res, retry, 'provider calls');
      retry = globalProvider.take('*'); if (retry) return refuse(res, retry, 'service busy');
    }
    next();
  };
}
