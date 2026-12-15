import { pool } from './db.js';
import { PRICE_GUARD } from './config.js';
import { DEFAULT_POLICY, type GuardMode, type GuardPolicy } from './reflector/guard.js';
import { writeAudit } from './audit.js';
import { log } from './logger.js';
import { MONEY_ROLES, type Actor } from './withdrawalQuotes.js';

// ─── Runtime-configurable price-guard policy ──────────────────────────────────────────
// Env gives the defaults (PRICE_GUARD_*). An owner/admin can override mode and thresholds from the operator console;
// overrides live in anchor_settings, are bounds-checked, audited with before/after, and take effect without a restart.
// HARD RULES that no setting can break: a reference older than 10 minutes never drives a price verdict (staleSec ≤ 600),
// and the guard can only ever refuse to START a new order (never touch an existing one) — that is code, not configuration.

export type Overrides = Partial<Pick<GuardPolicy, 'mode' | 'warnBps' | 'blockBps' | 'staleSec' | 'depegWarnBps' | 'depegBlockBps' | 'jumpWarnBps'>>;
export const BOUNDS = {
  warnBps: [10, 2000], blockBps: [20, 5000], staleSec: [60, 600], depegWarnBps: [5, 500], depegBlockBps: [10, 1000], jumpWarnBps: [10, 2000],
} as const;
export const CONFIG_REASONS = ['calibration', 'market_conditions', 'false_positive', 'incident_response', 'go_live', 'other'] as const;
const KEY = 'price_guard';
const MODES: GuardMode[] = ['off', 'advisory', 'enforce'];
export class ConfigError extends Error { constructor(public code: 'invalid' | 'forbidden', m: string) { super(m); } }

const envPolicy = (): GuardPolicy => ({ ...DEFAULT_POLICY, ...PRICE_GUARD });
let overrides: Overrides = {};

/** The policy in force right now (synchronous: read on every assessment). */
export const currentPolicy = (): GuardPolicy => ({ ...envPolicy(), ...overrides });
export const defaultPolicy = envPolicy;

export function validateOverrides(input: unknown): Overrides {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new ConfigError('invalid', 'config must be an object');
  const o = input as Record<string, unknown>; const out: Overrides = {};
  for (const k of Object.keys(o)) if (k !== 'mode' && !(k in BOUNDS)) throw new ConfigError('invalid', `unknown setting "${k}"`);
  if (o.mode !== undefined) {
    if (typeof o.mode !== 'string' || !MODES.includes(o.mode as GuardMode)) throw new ConfigError('invalid', `mode must be one of ${MODES.join(', ')}`);
    out.mode = o.mode as GuardMode;
  }
  for (const [k, [lo, hi]] of Object.entries(BOUNDS)) {
    if (o[k] === undefined) continue;
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v) || v < lo || v > hi) throw new ConfigError('invalid', `${k} must be a whole number between ${lo} and ${hi}`);
    (out as Record<string, number>)[k] = v;
  }
  const merged = { ...currentPolicy(), ...out };
  if (merged.warnBps >= merged.blockBps) throw new ConfigError('invalid', 'warnBps must be lower than blockBps');
  if (merged.depegWarnBps >= merged.depegBlockBps) throw new ConfigError('invalid', 'depegWarnBps must be lower than depegBlockBps');
  return out;
}

/** Load stored overrides (boot + periodic). Corrupt/invalid stored config is IGNORED (falls back to env defaults), never trusted. */
export async function refreshPolicy(): Promise<void> {
  try {
    const row = (await pool.query('SELECT value FROM nordstern.anchor_settings WHERE key = $1', [KEY])).rows[0];
    if (!row?.value) { overrides = {}; return; }
    const saved = JSON.parse(row.value) as unknown;
    overrides = {};                                                   // validate against env defaults, not against the previous override
    overrides = validateOverrides(saved);
  } catch (e) {
    overrides = {};
    log.warn('price_guard: stored config invalid or unreadable — using environment defaults', { error: (e as Error).message });
  }
}

export function startPolicyRefresh(everyMs = 30_000): void {
  void refreshPolicy();
  setInterval(() => void refreshPolicy(), everyMs).unref();
}

export async function savePolicy(input: unknown, d: { reason: unknown; note: unknown; actor: Actor }): Promise<GuardPolicy> {
  if (!MONEY_ROLES.includes(d.actor.role)) throw new ConfigError('forbidden', 'only an owner or admin may change the price guard');
  if (!CONFIG_REASONS.includes(d.reason as never)) throw new ConfigError('invalid', `reason must be one of: ${CONFIG_REASONS.join(', ')}`);
  const note = typeof d.note === 'string' ? d.note.trim() : '';
  if (note.length < 10) throw new ConfigError('invalid', 'a note of at least 10 characters explaining the change is required');
  const change = validateOverrides(input);
  if (Object.keys(change).length === 0) throw new ConfigError('invalid', 'nothing to change');
  const before = currentPolicy();
  const next: Overrides = { ...overrides, ...change };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO nordstern.anchor_settings (key, value, updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [KEY, JSON.stringify(next)]);
    const diff = Object.entries(change).map(([k, v]) => `${k}: ${(before as unknown as Record<string, unknown>)[k]} → ${v}`).join('; ');
    await writeAudit('price_guard.config', `${diff} reason=${d.reason} note=${JSON.stringify(note.slice(0, 500))} role=${d.actor.role}`, d.actor.id, client);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  overrides = next;
  return currentPolicy();
}

/** Test hook. */
export const _resetOverrides = () => { overrides = {}; };
