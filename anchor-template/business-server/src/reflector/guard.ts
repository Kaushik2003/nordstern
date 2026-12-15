import BigNumber from 'bignumber.js';
import type { ReferencePrice, ReferenceResult } from './reader.js';

// ─── Price guard: pure policy ──────────────────────────────────────────────────
// Decides whether the anchor's OWN rate looks sane against an independent reference. It never
// produces a price: the output is a verdict. Rules, in priority order:
//   • A reference older than `staleSec` (default 10 min) or unavailable can NEVER trigger a
//     price-based warning or block. It yields `degraded` and the flow proceeds.
//   • Only `enforce` mode can block, and only on positive evidence (deviation / depeg).
//   • `advisory` (default) never blocks; `off` does nothing.
// Callers apply the verdict ONLY when a new rate is created or locked, never to in-flight transactions.

export type GuardMode = 'off' | 'advisory' | 'enforce';
export type GuardStatus = 'off' | 'not_applicable' | 'ok' | 'warn' | 'block' | 'degraded';
export type ReasonCode =
  | 'reference_unavailable' | 'reference_stale'
  | 'deviation_warn' | 'deviation_block' | 'depeg_warn' | 'depeg_block' | 'jump_warn' | 'primary_unverified';

export interface GuardPolicy {
  mode: GuardMode;
  /** Primary vs reference, in basis points. */
  warnBps: number;
  blockBps: number;
  /** A reference older than this can't trigger price-based verdicts (default 600s). */
  staleSec: number;
  /** |USDC/USD − 1| in bps. */
  depegWarnBps: number;
  depegBlockBps: number;
  /** One 5-minute tick move (warn-only: a jump is a signal, not proof). */
  jumpWarnBps: number;
}

export const DEFAULT_POLICY: GuardPolicy = {
  mode: 'advisory', warnBps: 100, blockBps: 300, staleSec: 600, depegWarnBps: 50, depegBlockBps: 100, jumpWarnBps: 100,
};

export interface GuardReason { code: ReasonCode; message: string }

export interface GuardVerdict {
  status: GuardStatus;
  mode: GuardMode;
  /** True ONLY when mode is `enforce` and status is `block`. */
  blocked: boolean;
  reasons: GuardReason[];
  /** |primary − reference| / reference, bps (1 dp). null when no usable reference. */
  deviationBps: number | null;
  /** |USDC/USD − 1|, bps (1 dp). null when no usable reference. */
  depegBps: number | null;
  referenceAgeSec: number | null;
  checkedAt: string;
}

export interface GuardInput {
  applicable: boolean;
  /** The anchor's own executable rate. `unverified` = served from a stale cache (feed was down). */
  primary: { inrPerUsdc: string; unverified?: boolean };
  reference: ReferenceResult | null;
  now: number;
}

const bps = (a: BigNumber, b: BigNumber) => a.minus(b).abs().dividedBy(b).times(10_000);
const round1 = (n: BigNumber) => Number(n.toFixed(1));
const RANK = { ok: 0, warn: 1, block: 2 } as const;

export function evaluateGuard(input: GuardInput, policy: GuardPolicy): GuardVerdict {
  const base = { mode: policy.mode, checkedAt: new Date(input.now).toISOString() };
  const empty = { blocked: false, reasons: [] as GuardReason[], deviationBps: null, depegBps: null, referenceAgeSec: null };
  if (policy.mode === 'off') return { ...base, ...empty, status: 'off' };
  if (!input.applicable) return { ...base, ...empty, status: 'not_applicable' };

  const reasons: GuardReason[] = [];
  if (input.primary.unverified) reasons.push({ code: 'primary_unverified', message: 'the anchor\'s own rate comes from a stale cache (its feed is down)' });

  const ref = input.reference;
  if (!ref || !ref.ok) {
    reasons.push({ code: 'reference_unavailable', message: `no independent reference (${ref?.ok === false ? ref.reason : 'not consulted'})` });
    return { ...base, ...empty, reasons, status: 'degraded' };
  }
  const r: ReferencePrice = ref.price;
  const ageSec = Math.max(0, Math.floor((input.now - Date.parse(r.asOf)) / 1000));   // from the reference's own timestamp
  if (ageSec > policy.staleSec) {
    reasons.push({ code: 'reference_stale', message: `reference is ${ageSec}s old (limit ${policy.staleSec}s): not used for any price check` });
    return { ...base, ...empty, reasons, referenceAgeSec: ageSec, status: 'degraded' };
  }

  const sev = { worst: 'ok' as keyof typeof RANK };   // an object: TS can't track assignments made inside closures
  const raise = (level: 'warn' | 'block', reason: GuardReason) => { reasons.push(reason); if (RANK[level] > RANK[sev.worst]) sev.worst = level; };

  const primary = new BigNumber(input.primary.inrPerUsdc);
  const reference = new BigNumber(r.inrPerUsdc);
  const deviation = primary.isFinite() && primary.gt(0) ? bps(primary, reference) : null;
  if (deviation === null) raise('block', { code: 'deviation_block', message: 'the anchor\'s rate is not a positive number' });
  else if (deviation.gte(policy.blockBps)) raise('block', { code: 'deviation_block', message: `rate differs from the independent reference by ${round1(deviation)} bps (block at ${policy.blockBps})` });
  else if (deviation.gte(policy.warnBps)) raise('warn', { code: 'deviation_warn', message: `rate differs from the independent reference by ${round1(deviation)} bps (warn at ${policy.warnBps})` });

  const depeg = bps(new BigNumber(r.usdcUsd), new BigNumber(1));
  if (depeg.gte(policy.depegBlockBps)) raise('block', { code: 'depeg_block', message: `USDC trades ${round1(depeg)} bps from $1 (block at ${policy.depegBlockBps})` });
  else if (depeg.gte(policy.depegWarnBps)) raise('warn', { code: 'depeg_warn', message: `USDC trades ${round1(depeg)} bps from $1 (warn at ${policy.depegWarnBps})` });

  if (r.previous) {
    const jump = BigNumber.max(bps(new BigNumber(r.inrUsd), new BigNumber(r.previous.inrUsd)), bps(new BigNumber(r.usdcUsd), new BigNumber(r.previous.usdcUsd)));
    if (jump.gte(policy.jumpWarnBps)) raise('warn', { code: 'jump_warn', message: `a reference leg moved ${round1(jump)} bps in one 5-minute tick` });
  }
  if (input.primary.unverified && sev.worst === 'ok') sev.worst = 'warn';

  return {
    ...base, reasons, status: sev.worst, blocked: policy.mode === 'enforce' && sev.worst === 'block',
    deviationBps: deviation ? round1(deviation) : null, depegBps: round1(depeg), referenceAgeSec: ageSec,
  };
}
