import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.STELLAR_NETWORK = 'TESTNET'; });

import { diagnose, type Deps } from '../../scripts/registry-doctor.js';

const TESTNET = 'NETWORK_PASSPHRASE="Test SDF Network ; September 2015"\n';
const MAINNET = 'NETWORK_PASSPHRASE="Public Global Stellar Network ; September 2015"\n';

function deps(rows: Array<{ id: string; domain: string; network: string }>, tomls: Record<string, string>) {
  const renamed: Array<[string, string]> = [];
  const d: Deps = {
    rows: async () => rows.map((r) => ({ ...r })),
    fetchToml: async (domain) => tomls[domain] ?? null,
    rename: async (id, domain) => { renamed.push([id, domain]); },
  };
  return { d, renamed };
}

describe('registry-doctor (stale sep. domains + network verification)', () => {
  it('dry-run reports the rename but changes nothing; apply renames with proof', async () => {
    const rows = [{ id: 'acme', domain: 'sep.acme.nordstern.live', network: 'testnet' }];
    const tomls = { 'acme.nordstern.live': TESTNET };
    const dry = deps(rows, tomls);
    const f1 = await diagnose(dry.d, { apply: false });
    expect(f1[0]).toMatchObject({ domainAction: 'rename', newDomain: 'acme.nordstern.live', networkStatus: 'ok' });
    expect(dry.renamed).toEqual([]);
    const live = deps(rows, tomls);
    await diagnose(live.d, { apply: true });
    expect(live.renamed).toEqual([['acme', 'acme.nordstern.live']]);
  });

  it('is idempotent: an already-fixed row is untouched', async () => {
    const r = deps([{ id: 'acme', domain: 'acme.nordstern.live', network: 'testnet' }], { 'acme.nordstern.live': TESTNET });
    const f = await diagnose(r.d, { apply: true });
    expect(f[0].domainAction).toBe('none');
    expect(r.renamed).toEqual([]);
  });

  it('NEVER renames a legitimate sep. host that actually works', async () => {
    const r = deps([{ id: 'x', domain: 'sep.partner.example', network: 'testnet' }], { 'sep.partner.example': TESTNET, 'partner.example': TESTNET });
    await diagnose(r.d, { apply: true });
    expect(r.renamed).toEqual([]);
  });

  it('does NOT rename when the candidate has no proof (unreachable, or no passphrase)', async () => {
    const a = deps([{ id: 'a', domain: 'sep.a.example', network: 'testnet' }], {});
    expect((await diagnose(a.d, { apply: true }))[0].domainAction).toBe('unreachable');
    const b = deps([{ id: 'b', domain: 'sep.b.example', network: 'testnet' }], { 'b.example': 'garbage' });
    expect((await diagnose(b.d, { apply: true }))[0].domainAction).toBe('unreachable');
    expect(a.renamed.concat(b.renamed)).toEqual([]);
  });

  it('flags a declared-vs-observed network mismatch (reported, never auto-edited) and marks unreachable rows unverified', async () => {
    const r = deps([
      { id: 'wrong', domain: 'wrong.example', network: 'testnet' },
      { id: 'dark', domain: 'dark.example', network: 'testnet' },
    ], { 'wrong.example': MAINNET });
    const f = await diagnose(r.d, { apply: true });
    expect(f.find((x) => x.id === 'wrong')).toMatchObject({ declaredNetwork: 'testnet', observedNetwork: 'mainnet', networkStatus: 'mismatch' });
    expect(f.find((x) => x.id === 'dark')?.networkStatus).toBe('unverified'); // never reported "ok" without evidence
    expect(r.renamed).toEqual([]);
  });
});
