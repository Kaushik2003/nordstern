import BigNumber from 'bignumber.js';
import { pool } from './db.js';
import { ASSET_CODE, ASSET_ISSUER_PUBLIC, HORIZON_URL, TREASURY_PUBLIC, TREASURY_SCAN_LOOKBACK_DAYS } from './config.js';

// ─── Durable treasury ingestion ─────────────────────────────────────────────────────
// Every inbound USDC payment to the treasury is recorded ONCE, per payment OPERATION (a Stellar transaction can carry
// several), by walking Horizon's payments feed from a cursor persisted in the database. The cursor only advances in the
// same DB transaction that stores the page, so downtime, restarts, Horizon errors and high volume can delay a payment
// but never skip one. Quotes/classification are NOT consulted here: ingestion is independent of whether anyone is
// expecting the payment, which is what makes arbitrarily late payments discoverable (see reconcileInbound).

export interface InboundPayment {
  operationId: string; hash: string; memo: string | null; amount: string; paidAt: string; pagingToken: string; source: string | null;
}
export interface ScanConfig {
  horizonUrl: string; treasury: string; assetCode: string; assetIssuer: string;
  fetch?: typeof fetch; pageLimit?: number; maxPagesPerTick?: number; lookbackDays?: number; now?: () => number; timeoutMs?: number;
}
const KEY = 'inbound';
const PAYMENT_TYPES = new Set(['payment', 'path_payment_strict_receive', 'path_payment_strict_send']);

/** One Horizon payment-operation record (with `join=transactions`) → an inbound payment to the treasury, or null. */
export function toInbound(rec: any, cfg: Pick<ScanConfig, 'treasury' | 'assetCode' | 'assetIssuer'>): InboundPayment | null {
  if (!PAYMENT_TYPES.has(rec?.type)) return null;
  if (rec.transaction_successful === false || rec.transaction?.successful === false) return null;
  if (rec.to !== cfg.treasury || rec.asset_code !== cfg.assetCode || rec.asset_issuer !== cfg.assetIssuer) return null;
  const amount = new BigNumber(String(rec.amount));
  if (!amount.isFinite() || amount.lte(0)) return null;
  const tx = rec.transaction ?? {};
  return {
    operationId: String(rec.id), hash: String(rec.transaction_hash ?? tx.hash ?? ''), pagingToken: String(rec.paging_token),
    memo: tx.memo_type === 'text' && typeof tx.memo === 'string' ? tx.memo : null,
    amount: amount.toFixed(7), paidAt: new Date(rec.created_at).toISOString(), source: rec.from ?? rec.source_account ?? null,
  };
}

async function fetchPage(cfg: ScanConfig, o: { cursor?: string; order: 'asc' | 'desc' }): Promise<any[]> {
  const f = cfg.fetch ?? fetch;
  const qs = new URLSearchParams({ order: o.order, limit: String(cfg.pageLimit ?? 200), include_failed: 'false', join: 'transactions' });
  if (o.cursor) qs.set('cursor', o.cursor);
  const res = await f(`${cfg.horizonUrl.replace(/\/$/, '')}/accounts/${cfg.treasury}/payments?${qs}`, { signal: AbortSignal.timeout(cfg.timeoutMs ?? 15_000), headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`horizon ${res.status} on treasury payments`);
  const body = (await res.json()) as { _embedded?: { records?: any[] } };
  return body._embedded?.records ?? [];
}

async function store(inbound: InboundPayment[], cursor: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const p of inbound) {
      await client.query(
        `INSERT INTO nordstern.treasury_inbound (operation_id, tx_hash, memo, amount_usdc, paid_at, paging_token, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (operation_id) DO NOTHING`,
        [p.operationId, p.hash, p.memo, p.amount, p.paidAt, p.pagingToken, p.source]);
    }
    await client.query(
      `INSERT INTO nordstern.treasury_scan_state (key, cursor) VALUES ($1,$2)
       ON CONFLICT (key) DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = now()`, [KEY, cursor]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

export const getCursor = async (): Promise<string | null> =>
  (await pool.query('SELECT cursor FROM nordstern.treasury_scan_state WHERE key = $1', [KEY])).rows[0]?.cursor ?? null;

/**
 * Catch the ledger up to Horizon. Returns how many NEW payments were stored. Safe to call from several places and
 * repeatedly: stores are idempotent by operation id and serialised by an advisory lock.
 */
export async function ingestTreasury(cfg: ScanConfig = defaultConfig()): Promise<{ stored: number; caughtUp: boolean }> {
  if (!cfg.treasury) return { stored: 0, caughtUp: true };
  const lock = await pool.connect();
  try {
    const got = (await lock.query(`SELECT pg_try_advisory_lock(hashtext('nordstern.treasury_ingest')) AS ok`)).rows[0].ok;
    if (!got) return { stored: 0, caughtUp: false };            // another tick is already ingesting
    try {
      let stored = 0;
      let cursor = await getCursor();

      if (cursor === null) {
        // First run. Walk BACK from the newest payment over the lookback window, store it, then start the durable
        // cursor at the newest token seen: anything newer is picked up by the ascending walk below. lookback 0 = full history.
        const cutoff = (cfg.now?.() ?? Date.now()) - (cfg.lookbackDays ?? TREASURY_SCAN_LOOKBACK_DAYS) * 86_400_000;
        const full = (cfg.lookbackDays ?? TREASURY_SCAN_LOOKBACK_DAYS) === 0;
        let newest: string | null = null; let back: string | undefined; let done = false;
        const found: InboundPayment[] = [];
        for (let i = 0; i < (cfg.maxPagesPerTick ?? 25) * 4 && !done && !full; i++) {
          const page = await fetchPage(cfg, { order: 'desc', ...(back ? { cursor: back } : {}) });
          if (page.length === 0) break;
          newest ??= String(page[0].paging_token);
          for (const rec of page) {
            if (Date.parse(rec.created_at) < cutoff) { done = true; break; }
            const p = toInbound(rec, cfg); if (p) found.push(p);
          }
          back = String(page[page.length - 1].paging_token);
          if (page.length < (cfg.pageLimit ?? 200)) break;
        }
        cursor = full ? '0' : (newest ?? '0');
        await store(found, cursor); stored += found.length;
      }

      for (let i = 0; i < (cfg.maxPagesPerTick ?? 25); i++) {
        const page = await fetchPage(cfg, { order: 'asc', cursor: cursor! });
        if (page.length === 0) return { stored, caughtUp: true };
        const inbound = page.map((r) => toInbound(r, cfg)).filter((p): p is InboundPayment => !!p);
        cursor = String(page[page.length - 1].paging_token);
        await store(inbound, cursor);
        stored += inbound.length;
        if (page.length < (cfg.pageLimit ?? 200)) return { stored, caughtUp: true };
      }
      return { stored, caughtUp: false };                        // more history remains: the next tick continues from the cursor
    } finally {
      await lock.query(`SELECT pg_advisory_unlock(hashtext('nordstern.treasury_ingest'))`);
    }
  } finally { lock.release(); }
}

export function defaultConfig(): ScanConfig {
  return { horizonUrl: HORIZON_URL, treasury: TREASURY_PUBLIC, assetCode: ASSET_CODE, assetIssuer: ASSET_ISSUER_PUBLIC };
}

/** Inbound payments that carry no memo or one no withdrawal quote claims — visible to operators, never silently dropped. */
export async function listUnmatchedInbound(limit = 100) {
  const { rows } = await pool.query(
    `SELECT i.operation_id, i.tx_hash, i.memo, i.amount_usdc, i.paid_at, i.source FROM nordstern.treasury_inbound i
      WHERE NOT EXISTS (SELECT 1 FROM nordstern.withdrawal_receipts r WHERE r.operation_id = i.operation_id)
        AND NOT EXISTS (SELECT 1 FROM nordstern.deposit_releases d WHERE d.memo = i.memo)
      ORDER BY i.paid_at DESC LIMIT $1`, [limit]);
  return rows.map((r) => ({ operationId: r.operation_id, hash: r.tx_hash, memo: r.memo, amountUsdc: r.amount_usdc, paidAt: r.paid_at, source: r.source }));
}
