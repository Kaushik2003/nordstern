import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from './_harness.js';

// The durable treasury cursor against a FAKE Horizon (a paged, ordered payments feed) and REAL Postgres.
const TREASURY = 'GTREASURY';
const ISSUER = 'GISSUER';
const NOW = Date.parse('2026-12-20T12:00:00Z');

interface Rec { id: string; paging_token: string; type: string; created_at: string; transaction_hash: string; transaction_successful: boolean; to?: string; from?: string; asset_code?: string; asset_issuer?: string; amount?: string; transaction: { memo_type: string; memo?: string; successful: boolean; hash: string } }
let seq = 0;
const rec = (o: Partial<{ memo: string | null; amount: string; to: string; asset: string; issuer: string; type: string; ok: boolean; at: number; tx: string; id: string }> = {}): Rec => {
  const n = ++seq; const id = o.id ?? String(1000 + n); const tx = o.tx ?? `tx${n}`;
  return { id, paging_token: id, type: o.type ?? 'payment', created_at: new Date(o.at ?? NOW - 1000 * (1000 - n)).toISOString(), transaction_hash: tx, transaction_successful: o.ok ?? true,
    to: o.to ?? TREASURY, from: 'GCUSTOMER', asset_code: o.asset ?? 'USDC', asset_issuer: o.issuer ?? ISSUER, amount: o.amount ?? '10.0000000',
    transaction: { memo_type: o.memo === null ? 'none' : 'text', ...(o.memo === null ? {} : { memo: o.memo ?? 'MEMO1' }), successful: o.ok ?? true, hash: tx } };
};

class FakeHorizon {
  feed: Rec[] = []; calls: string[] = []; failNext = 0;
  fetch = async (url: string | URL | Request) => {
    const u = new URL(String(url)); this.calls.push(u.search);
    if (this.failNext > 0) { this.failNext--; return new Response('boom', { status: 503 }); }
    const order = u.searchParams.get('order'); const cursor = u.searchParams.get('cursor'); const limit = Number(u.searchParams.get('limit'));
    let list = [...this.feed].sort((a, b) => Number(a.paging_token) - Number(b.paging_token));
    if (order === 'desc') list.reverse();
    if (cursor !== null) list = list.filter((r) => (order === 'desc' ? Number(r.paging_token) < Number(cursor) : Number(r.paging_token) > Number(cursor)));
    return new Response(JSON.stringify({ _embedded: { records: list.slice(0, limit) } }), { status: 200 });
  };
}

let tdb: TestDb; let pool: Pool; let L: typeof import('../treasuryLedger.js'); let hz: FakeHorizon;
const cfg = (o: Record<string, unknown> = {}) => ({ horizonUrl: 'https://h', treasury: TREASURY, assetCode: 'USDC', assetIssuer: ISSUER, fetch: hz.fetch as unknown as typeof fetch, pageLimit: 3, maxPagesPerTick: 100, lookbackDays: 30, now: () => NOW, ...o });
const stored = async () => (await pool.query('SELECT operation_id FROM nordstern.treasury_inbound ORDER BY paging_token::bigint')).rows.map((r) => r.operation_id);

beforeAll(async () => { tdb = await startTestDb(); pool = tdb.pool; L = await import('../treasuryLedger.js'); }, 180_000);
afterAll(async () => { await tdb?.stop(); });
beforeEach(async () => { await pool.query('TRUNCATE nordstern.treasury_inbound, nordstern.treasury_scan_state'); hz = new FakeHorizon(); seq = 0; });

describe('toInbound: only genuine inbound USDC payments, one per OPERATION', () => {
  const c = { treasury: TREASURY, assetCode: 'USDC', assetIssuer: ISSUER };
  it('accepts payments and path payments to the treasury', () => {
    expect(L.toInbound(rec({ id: '7' }), c)).toMatchObject({ operationId: '7', memo: 'MEMO1', amount: '10.0000000' });
    expect(L.toInbound(rec({ type: 'path_payment_strict_receive' }), c)).not.toBeNull();
  });
  it.each([
    ['another account', { to: 'GOTHER' }], ['another asset', { asset: 'EURC' }], ['an impostor issuer', { issuer: 'GFAKE' }], ['a failed transaction', { ok: false }],
    ['a non-payment op', { type: 'create_account' }], ['zero', { amount: '0' }],
  ])('ignores %s', (_n, o) => { expect(L.toInbound(rec(o), c)).toBeNull(); });
  it('records memo-less and non-text-memo payments (with a null memo) so they stay visible', () => {
    expect(L.toInbound(rec({ memo: null }), c)).toMatchObject({ memo: null });
  });
  it('two operations of ONE transaction are two inbound payments with distinct ids and the same tx hash', () => {
    const a = L.toInbound(rec({ id: '51', tx: 'same' }), c)!, b = L.toInbound(rec({ id: '52', tx: 'same' }), c)!;
    expect([a.operationId, b.operationId]).toEqual(['51', '52']); expect(a.hash).toBe(b.hash);
  });
});

describe('ingestion walks a durable cursor', () => {
  it('first run: stores the lookback window, persists the cursor at the newest payment', async () => {
    hz.feed = [rec({ id: '1', at: NOW - 40 * 86_400_000 }), rec({ id: '2', at: NOW - 10 * 86_400_000 }), rec({ id: '3', at: NOW - 86_400_000 })];
    const r = await L.ingestTreasury(cfg());
    expect(r.caughtUp).toBe(true);
    expect(await stored()).toEqual(['2', '3']);                                  // the 40-day-old payment is outside the 30-day lookback
    expect(await L.getCursor()).toBe('3');
  });
  it('lookbackDays 0 = FULL history from the beginning', async () => {
    hz.feed = [rec({ id: '1', at: NOW - 400 * 86_400_000 }), rec({ id: '2' })];
    await L.ingestTreasury(cfg({ lookbackDays: 0 }));
    expect(await stored()).toEqual(['1', '2']);
  });
  it('HIGH VOLUME: 50 payments across many pages (page size 3) are all stored, in order, none skipped', async () => {
    hz.feed = Array.from({ length: 50 }, (_, i) => rec({ id: String(100 + i), memo: `M${i}` }));
    await L.ingestTreasury(cfg());
    expect(await stored()).toEqual(hz.feed.map((r) => r.id));
  });
  it('DOWNTIME: payments that landed while we were offline are picked up from the cursor, never missed', async () => {
    hz.feed = [rec({ id: '10' }), rec({ id: '11' })];
    await L.ingestTreasury(cfg());
    hz.feed.push(...Array.from({ length: 30 }, (_, i) => rec({ id: String(20 + i) })));        // 30 payments while "down"
    await L.ingestTreasury(cfg());
    expect((await stored()).length).toBe(32); expect(await L.getCursor()).toBe('49');
  });
  it('a bounded tick resumes next tick from the cursor (catch-up spans several ticks)', async () => {
    hz.feed = Array.from({ length: 20 }, (_, i) => rec({ id: String(100 + i) }));
    await L.ingestTreasury(cfg({ lookbackDays: 0, pageLimit: 3, maxPagesPerTick: 2 }));         // 2 pages = 6 payments
    expect((await stored()).length).toBe(6);
    let r = { caughtUp: false };
    for (let i = 0; i < 10 && !r.caughtUp; i++) r = await L.ingestTreasury(cfg({ lookbackDays: 0, pageLimit: 3, maxPagesPerTick: 2 }));
    expect((await stored()).length).toBe(20);
  });
  it('a Horizon failure mid-walk does NOT advance the cursor past unstored payments; the retry completes the job', async () => {
    hz.feed = Array.from({ length: 9 }, (_, i) => rec({ id: String(100 + i) }));
    await L.ingestTreasury(cfg({ lookbackDays: 0, maxPagesPerTick: 1 }));                       // 3 stored, cursor 102
    hz.failNext = 1;
    await expect(L.ingestTreasury(cfg({ lookbackDays: 0 }))).rejects.toThrow(/horizon 503/);
    expect(await L.getCursor()).toBe('102'); expect((await stored()).length).toBe(3);
    await L.ingestTreasury(cfg({ lookbackDays: 0 }));
    expect((await stored()).length).toBe(9);
  });
  it('re-ingesting is idempotent (same operations, no duplicates), including a replayed page', async () => {
    hz.feed = [rec({ id: '1' }), rec({ id: '2' })];
    await L.ingestTreasury(cfg());
    await pool.query('TRUNCATE nordstern.treasury_scan_state');                                  // simulate a lost cursor: rescan from the lookback
    await L.ingestTreasury(cfg());
    expect(await stored()).toEqual(['1', '2']);
  });
  it('the cursor advances over operations that are NOT ours (other assets, other accounts), so they are never re-fetched', async () => {
    hz.feed = [rec({ id: '1' }), rec({ id: '2', asset: 'EURC' }), rec({ id: '3', to: 'GX' }), rec({ id: '4', ok: false })];
    await L.ingestTreasury(cfg());
    expect(await stored()).toEqual(['1']); expect(await L.getCursor()).toBe('4');
  });
  it('two payment operations in one transaction are both stored', async () => {
    hz.feed = [rec({ id: '51', tx: 'T' }), rec({ id: '52', tx: 'T' })];
    await L.ingestTreasury(cfg());
    expect(await stored()).toEqual(['51', '52']);
    expect((await pool.query("SELECT DISTINCT tx_hash FROM nordstern.treasury_inbound")).rows).toHaveLength(1);
  });
  it('concurrent ticks do not double-ingest or fight over the cursor', async () => {
    hz.feed = Array.from({ length: 12 }, (_, i) => rec({ id: String(100 + i) }));
    await Promise.all([L.ingestTreasury(cfg()), L.ingestTreasury(cfg()), L.ingestTreasury(cfg())]);
    await L.ingestTreasury(cfg());
    expect((await stored()).length).toBe(12);
  });
  it('an empty treasury starts at cursor 0 so the very first payment is never missed', async () => {
    await L.ingestTreasury(cfg());
    expect(await L.getCursor()).toBe('0');
    hz.feed = [rec({ id: '5' })]; await L.ingestTreasury(cfg());
    expect(await stored()).toEqual(['5']);
  });
});
