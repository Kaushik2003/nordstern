import { beforeAll, describe, expect, it } from 'vitest';
import { type Anchor, type IssuedAsset, fiatAsset, money, stellarAsset } from '../../src/index.js';
import { liveConfig, makeClient, record } from './_env.js';

const cfg = liveConfig();
const ns = makeClient(cfg);
let anchor: Anchor;
let asset: IssuedAsset;

describe('LIVE discovery & quotes (non-interactive, no funds needed)', () => {
  beforeAll(async () => {
    const all = await ns.anchors.list();
    anchor = all.find((a) => a.id === cfg.anchorId)!;
    record('discovery', { count: all.length, ids: all.map((a) => a.id) });
  });

  it('the aggregator serves TESTNET and lists the target anchor, bound to its own domain', () => {
    expect(anchor, `anchor "${cfg.anchorId}" not found on this aggregator`).toBeDefined();
    expect(anchor.network).toBe('testnet');
    expect(new URL(anchor.stellarTomlUrl).host).toBe(anchor.homeDomain);
    record('anchor', anchor);
  });

  it('the anchor offers at least one issuer-qualified asset and the rail under test', () => {
    const withIssuer = anchor.assets.find((a) => a.issuer);
    expect(withIssuer, 'registry lists no asset with an issuer for this anchor (registration must include assetIssuer)').toBeDefined();
    asset = stellarAsset(withIssuer!.code, withIssuer!.issuer!);
    expect(anchor.rails).toContain(cfg.rail);
    expect(anchor.available, 'the aggregator considers this anchor unavailable').toBe(true);
  });

  it('anchors.get returns the same anchor', async () => {
    expect((await ns.anchors.get(cfg.anchorId)).homeDomain).toBe(anchor.homeDomain);
  });

  it('BUY quotes: validated, internally consistent, ranked, indicative', async () => {
    const quotes = await ns.quotes.compare({ side: 'buy', pay: money(fiatAsset('INR'), cfg.buyInr), asset, rail: cfg.rail });
    expect(quotes.length).toBeGreaterThan(0);
    expect(quotes.every((q) => q.indicative)).toBe(true);
    expect(quotes.map((q) => q.rank)).toEqual(quotes.map((_, i) => i + 1));
    const receive = quotes.map((q) => Number(q.receive.amount));
    expect([...receive].sort((a, b) => b - a)).toEqual(receive);          // best (most received) first
    expect(quotes.some((q) => q.anchorId === cfg.anchorId)).toBe(true);
    record('buyQuotes', quotes.map((q) => ({ anchor: q.anchorId, pay: q.pay.amount, receive: q.receive.amount, fee: q.fee.amount, rate: q.rate, limits: q.limits })));
  });

  it('SELL quotes: validated, internally consistent, ranked', async () => {
    const quotes = await ns.quotes.compare({ side: 'sell', send: money(asset, cfg.sellAsset), fiat: fiatAsset('INR'), rail: cfg.rail });
    expect(quotes.length).toBeGreaterThan(0);
    const receive = quotes.map((q) => Number(q.receive.amount));
    expect([...receive].sort((a, b) => b - a)).toEqual(receive);
    record('sellQuotes', quotes.map((q) => ({ anchor: q.anchorId, send: q.pay.amount, receive: q.receive.amount, fee: q.fee.amount, limits: q.limits })));
  });
});
