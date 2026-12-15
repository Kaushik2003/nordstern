#!/usr/bin/env -S npx tsx
/**
 * Registry doctor — safe remediation for rows registered BEFORE DL-011.
 *
 *   npx tsx scripts/registry-doctor.ts            # dry run (default): report only
 *   npx tsx scripts/registry-doctor.ts --apply    # apply the proven domain fixes
 *
 * 1. STALE `sep.` DOMAINS. platform-api used to register `sep.<homeDomain>`; no such host
 *    exists. A row is renamed ONLY when (a) its current domain's stellar.toml is unreachable AND
 *    (b) the domain without `sep.` serves a stellar.toml with a NETWORK_PASSPHRASE. A legitimate
 *    `sep.` host that works is left alone. Evidence-based, never a blind regexp UPDATE.
 * 2. NETWORK VERIFICATION. The `network` column was backfilled from this aggregator's own
 *    STELLAR_NETWORK, i.e. an ASSUMPTION. Each row is compared with the passphrase its
 *    stellar.toml actually declares. Mismatches are REPORTED (exit 1), never auto-edited — a human
 *    decides whether to re-register or suspend. Unreachable anchors are "unverified", not "ok".
 *
 * Idempotent. Needs DATABASE_URL (+ ALLOW_PRIVATE_ANCHOR_HOSTS=true for dev stacks).
 */
import { pathToFileURL } from 'node:url';
import { NETWORK, NETWORK_PASSPHRASES, type Network } from '../src/config.js';
import { safeFetch } from '../src/security.js';

export interface Row { id: string; domain: string; network: string }
export type NetworkStatus = 'ok' | 'mismatch' | 'unverified';
export interface Finding {
  id: string; domain: string;
  domainAction: 'none' | 'rename' | 'unreachable';
  newDomain?: string;
  declaredNetwork: string; observedNetwork: Network | null; networkStatus: NetworkStatus;
}
export interface Deps {
  rows: () => Promise<Row[]>;
  /** stellar.toml text for a domain, or null when unreachable. */
  fetchToml: (domain: string) => Promise<string | null>;
  rename: (id: string, domain: string) => Promise<void>;
}

const passphraseOf = (toml: string | null) => toml?.match(/^NETWORK_PASSPHRASE\s*=\s*"([^"]+)"/m)?.[1] ?? null;
const networkOf = (toml: string | null): Network | null => {
  const p = passphraseOf(toml);
  return p === NETWORK_PASSPHRASES.testnet ? 'testnet' : p === NETWORK_PASSPHRASES.mainnet ? 'mainnet' : null;
};

export async function diagnose(deps: Deps, opts: { apply: boolean }): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const row of await deps.rows()) {
    let domain = row.domain;
    let toml = await deps.fetchToml(domain);
    let domainAction: Finding['domainAction'] = 'none';
    let newDomain: string | undefined;

    if (toml === null && domain.startsWith('sep.')) {
      const candidate = domain.slice('sep.'.length);
      const candToml = await deps.fetchToml(candidate);
      if (candToml !== null && passphraseOf(candToml)) {
        domainAction = 'rename'; newDomain = candidate; domain = candidate; toml = candToml;
        if (opts.apply) await deps.rename(row.id, candidate);
      } else domainAction = 'unreachable';
    } else if (toml === null) domainAction = 'unreachable';

    const observed = networkOf(toml);
    const networkStatus: NetworkStatus = observed === null ? 'unverified' : observed === row.network ? 'ok' : 'mismatch';
    out.push({ id: row.id, domain: row.domain, domainAction, newDomain, declaredNetwork: row.network, observedNetwork: observed, networkStatus });
  }
  return out;
}

// ── real wiring ──────────────────────────────────────────────────────────────────
export async function realDeps(): Promise<Deps> {
  const { pool } = await import('../src/db.js');
  return {
    rows: async () => (await pool.query('SELECT id, domain, network FROM aggregator.anchors ORDER BY id')).rows,
    fetchToml: async (domain) => {
      const scheme = /localhost|127\.0\.0\.1/.test(domain) ? 'http' : 'https'; // same rule as /transactions/start
      try {
        const r = await safeFetch(`${scheme}://${domain}/.well-known/stellar.toml`, {}, { timeoutMs: 8000 });
        return r.ok ? await r.text() : null;
      } catch { return null; }
    },
    rename: async (id, domain) => {
      await pool.query('UPDATE aggregator.anchors SET domain = $1, updated_at = now() WHERE id = $2', [domain, id]);
      await pool.query(`INSERT INTO aggregator.audit_logs (event_type, description, actor) VALUES ('registry.domain_fixed', $1, 'registry-doctor')`,
        [`${id}: domain -> ${domain}`]);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {   // pathToFileURL, so it also matches on Windows
  const apply = process.argv.includes('--apply');
  (async () => {
    const findings = await diagnose(await realDeps(), { apply });
    console.log(`aggregator network: ${NETWORK}  mode: ${apply ? 'APPLY' : 'dry-run'}`);
    for (const f of findings) {
      const dom = f.domainAction === 'rename' ? `${apply ? 'RENAMED' : 'would rename'} ${f.domain} -> ${f.newDomain}` : f.domainAction === 'unreachable' ? `UNREACHABLE ${f.domain}` : 'domain ok';
      console.log(`${f.id.padEnd(24)} ${dom} | network declared=${f.declaredNetwork} observed=${f.observedNetwork ?? '?'} -> ${f.networkStatus}`);
    }
    const bad = findings.filter((f) => f.networkStatus === 'mismatch' || f.domainAction === 'unreachable');
    if (bad.length) console.log(`\n${bad.length} anchor(s) need attention (network mismatch / unreachable). Nothing was changed for those.`);
    process.exit(bad.length ? 1 : 0);
  })().catch((e) => { console.error(e); process.exit(2); });
}
