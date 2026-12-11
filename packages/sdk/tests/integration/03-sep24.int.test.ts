import { describe, expect, it } from 'vitest';
import { AbortedError, fiatAsset, stellarAsset } from '../../src/index.js';
import { keypairWallet, liveConfig, makeClient, record, testKeypair } from './_env.js';

const cfg = liveConfig();
const kp = testKeypair(cfg);
const wallet = keypairWallet(kp);

describe('LIVE SEP-24 start + first read (does NOT complete the interactive step: KYC is never bypassed)', () => {
  it('deposit and withdrawal start return validated interactive URLs, and the new transactions read back as `incomplete`', async () => {
    const ns = makeClient(cfg);
    const anchor = await ns.anchors.get(cfg.anchorId);
    const a = anchor.assets.find((x) => x.issuer)!;
    const asset = stellarAsset(a.code, a.issuer!);
    const session = await ns.sessions.open({ anchorId: cfg.anchorId, wallet });

    const dep = await ns.deposits.start(session, { asset });
    const wd = await ns.withdrawals.start(session, { asset, amount: cfg.sellAsset });
    for (const t of [dep, wd]) {
      expect(new URL(t.url).host, 'interactive URL must be on the anchor\'s own domain').toBe(anchor.homeDomain);
      expect(t.account).toBe(kp.publicKey());
    }
    expect(dep.id).not.toBe(wd.id);

    // First read of each: the SDK validates the real response shape (string amounts, status vocabulary, ownership).
    const dTx = await ns.transactions.get(session, dep);
    const wTx = await ns.transactions.get(session, wd);
    expect(dTx.kind).toBe('deposit'); expect(wTx.kind).toBe('withdrawal');
    expect(dTx.status, 'SEP-24: a freshly started transaction awaits the interactive flow').toBe('incomplete');
    expect(wTx.status).toBe('incomplete');
    expect(dTx.terminal).toBe(false);
    record('sep24Start', { deposit: { id: dep.id, status: dTx.status }, withdrawal: { id: wd.id, status: wTx.status }, interactiveHost: new URL(dep.url).host });
  });

  it('watch() works against the real server and is cancellable', async () => {
    const ns = makeClient(cfg);
    const anchor = await ns.anchors.get(cfg.anchorId);
    const a = anchor.assets.find((x) => x.issuer)!;
    const asset = stellarAsset(a.code, a.issuer!);
    const session = await ns.sessions.open({ anchorId: cfg.anchorId, wallet });
    const started = await ns.withdrawals.start(session, { asset });
    const ac = new AbortController();
    const seen: string[] = [];
    const run = (async () => { for await (const t of ns.transactions.watch(session, started, { intervalMs: 500, signal: ac.signal })) seen.push(t.status); })();
    await new Promise((r) => setTimeout(r, 1500));
    ac.abort();
    await expect(run).rejects.toBeInstanceOf(AbortedError);
    expect(seen[0]).toBe('incomplete');
  });

  it('rejects an asset the anchor does not list, before touching the anchor', async () => {
    const ns = makeClient(cfg);
    const session = await ns.sessions.open({ anchorId: cfg.anchorId, wallet });
    await expect(ns.deposits.start(session, { asset: stellarAsset('ZZZZ', kp.publicKey()) })).rejects.toMatchObject({ code: 'unsupported_asset' });
    void fiatAsset;
  });
});
