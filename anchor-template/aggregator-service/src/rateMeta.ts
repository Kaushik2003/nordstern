// ─── Advisory price-oracle metadata, as relayed from an anchor ───────────────────────
// An anchor's /api/quote may carry `reference` (independent market data, e.g. Reflector) and `guard` (how its own rate
// compares). They are ADVISORY and ANCHOR-REPORTED: the aggregator never prices from them and cannot vouch for them.
// It only relays a strictly validated, re-built subset (no free text beyond short fixed vocab), and drops anything
// malformed rather than forwarding it. The one thing it ACTS on is guard.blocked === true: an anchor that is refusing
// new orders for a price check is excluded from quotes (and reported as such).

export interface RateReference {
  source: 'reflector'; role: 'reference_only'; referenceNetwork: 'mainnet' | 'testnet'; anchorNetwork: 'mainnet' | 'testnet';
  inrPerUsdc: string; asOf: string; ageSeconds: number;
}
export interface RateGuard {
  status: 'ok' | 'warn' | 'block' | 'degraded' | 'off' | 'not_applicable';
  mode: 'off' | 'advisory' | 'enforce'; blocked: boolean; deviationBps: number | null; depegBps: number | null; reasons: string[];
}
export interface RateMeta { reference?: RateReference; guard?: RateGuard }

const NET = new Set(['mainnet', 'testnet']);
const STATUS = new Set(['ok', 'warn', 'block', 'degraded', 'off', 'not_applicable']);
const MODE = new Set(['off', 'advisory', 'enforce']);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const bps = (x: unknown): number | null | undefined => (x === null ? null : typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1_000_000 ? Math.round(x * 10) / 10 : undefined);

export function validateReference(x: unknown): RateReference | undefined {
  if (!isObj(x)) return undefined;
  if (x.source !== 'reflector' || x.role !== 'reference_only') return undefined;
  if (typeof x.referenceNetwork !== 'string' || !NET.has(x.referenceNetwork) || typeof x.anchorNetwork !== 'string' || !NET.has(x.anchorNetwork)) return undefined;
  if (typeof x.inrPerUsdc !== 'string' || !/^\d{1,9}(\.\d{1,8})?$/.test(x.inrPerUsdc) || Number(x.inrPerUsdc) <= 0) return undefined;
  if (typeof x.asOf !== 'string' || Number.isNaN(Date.parse(x.asOf))) return undefined;
  if (typeof x.ageSeconds !== 'number' || !Number.isInteger(x.ageSeconds) || x.ageSeconds < 0 || x.ageSeconds > 31_536_000) return undefined;
  return { source: 'reflector', role: 'reference_only', referenceNetwork: x.referenceNetwork as 'mainnet' | 'testnet', anchorNetwork: x.anchorNetwork as 'mainnet' | 'testnet',
    inrPerUsdc: x.inrPerUsdc, asOf: new Date(x.asOf).toISOString(), ageSeconds: x.ageSeconds };
}

export function validateGuard(x: unknown): RateGuard | undefined {
  if (!isObj(x)) return undefined;
  if (typeof x.status !== 'string' || !STATUS.has(x.status) || typeof x.mode !== 'string' || !MODE.has(x.mode) || typeof x.blocked !== 'boolean') return undefined;
  const dev = bps(x.deviationBps), dep = bps(x.depegBps);
  if (dev === undefined || dep === undefined) return undefined;
  if (!Array.isArray(x.reasons) || x.reasons.length > 10) return undefined;
  const reasons: string[] = [];
  for (const r of x.reasons) {
    const code = isObj(r) ? r.code : r;   // the anchor sends {code,message}; our own stored copy holds bare codes
    if (typeof code !== 'string' || !/^[a-z_]{1,40}$/.test(code)) return undefined;
    reasons.push(code);
  }
  // `blocked` only means something in enforce mode with a block verdict; an inconsistent claim is dropped, not trusted.
  if (x.blocked && !(x.mode === 'enforce' && x.status === 'block')) return undefined;
  return { status: x.status as RateGuard['status'], mode: x.mode as RateGuard['mode'], blocked: x.blocked, deviationBps: dev, depegBps: dep, reasons };
}

/** Pull whatever valid advisory metadata the body carries. Malformed parts are dropped individually. */
export function extractRateMeta(body: unknown): RateMeta {
  if (!isObj(body)) return {};
  const reference = validateReference(body.reference), guard = validateGuard(body.guard);
  return { ...(reference ? { reference } : {}), ...(guard ? { guard } : {}) };
}
