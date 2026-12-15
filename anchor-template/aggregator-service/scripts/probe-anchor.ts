#!/usr/bin/env -S npx tsx
/**
 * Probe a provisioned anchor for what a BROWSER SDK needs (B6):
 *   usage: npx tsx scripts/probe-anchor.ts <anchorBaseUrl> [--origin https://app.example] [--network testnet|mainnet]
 *   e.g.   npx tsx scripts/probe-anchor.ts https://acme.nordstern.live
 *
 * Checks stellar.toml (SEP-1), CORS (incl. the duplicate-header trap that browsers reject),
 * a full SEP-10 round trip validated with stellar-sdk's WebAuth primitives (no hand-rolled
 * crypto), and SEP-24 /info. Exit code 1 if any check fails. Read-only apart from requesting a
 * SEP-10 token for a throwaway keypair.
 */
import { pathToFileURL } from 'node:url';
import { Keypair, StrKey, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';

export interface Check { name: string; ok: boolean; detail: string }
const PASSPHRASE = { testnet: 'Test SDF Network ; September 2015', mainnet: 'Public Global Stellar Network ; September 2015' };

const tomlField = (t: string, k: string) => t.match(new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm'))?.[1];

/** One browser-visible CORS check: exactly one ACAO value that allows our origin. */
function corsVerdict(res: Response, origin: string): { ok: boolean; detail: string } {
  const acao = res.headers.get('access-control-allow-origin');
  if (!acao) return { ok: false, detail: 'no Access-Control-Allow-Origin header' };
  // fetch() joins duplicate headers with ", " — browsers REJECT multi-valued ACAO.
  if (acao.includes(',')) return { ok: false, detail: `duplicate ACAO ("${acao}") — browsers will reject this` };
  if (acao !== '*' && acao !== origin) return { ok: false, detail: `ACAO "${acao}" does not allow ${origin}` };
  return { ok: true, detail: `ACAO ${acao}` };
}

export async function probeAnchor(baseUrl: string, opts: { origin?: string; network?: 'testnet' | 'mainnet' } = {}): Promise<Check[]> {
  const origin = opts.origin ?? 'https://sdk-probe.example';
  const network = opts.network ?? 'testnet';
  const out: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => { out.push({ name, ok, detail }); return ok; };
  const get = (url: string, init: RequestInit = {}) =>
    fetch(url, { ...init, headers: { Origin: origin, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(10_000) });
  const base = baseUrl.replace(/\/$/, '');
  const homeDomain = new URL(base).host;

  // ── SEP-1 ──
  let toml = '';
  try {
    const r = await get(`${base}/.well-known/stellar.toml`);
    toml = await r.text();
    add('stellar.toml reachable', r.ok, `HTTP ${r.status}`);
    const c = corsVerdict(r, origin); add('stellar.toml CORS (SEP-1 requires it)', c.ok, c.detail);
  } catch (e) { add('stellar.toml reachable', false, (e as Error).message); return out; }

  const passphrase = tomlField(toml, 'NETWORK_PASSPHRASE');
  const webAuth = tomlField(toml, 'WEB_AUTH_ENDPOINT');
  const transfer = tomlField(toml, 'TRANSFER_SERVER_SEP0024');
  const signing = tomlField(toml, 'SIGNING_KEY');
  add('NETWORK_PASSPHRASE matches expected network', passphrase === PASSPHRASE[network], `${passphrase} (expected ${network})`);
  add('SIGNING_KEY is a valid public key', !!signing && StrKey.isValidEd25519PublicKey(signing), String(signing));
  for (const [label, v] of [['WEB_AUTH_ENDPOINT', webAuth], ['TRANSFER_SERVER_SEP0024', transfer]] as const) {
    let sameHost = false;
    try { sameHost = !!v && new URL(v).host === homeDomain; } catch { /* invalid */ }
    add(`${label} on the anchor's own host`, sameHost, `${v} (home domain ${homeDomain})`);
  }
  if (!webAuth || !transfer || !signing || !passphrase) return out;

  // ── CORS on the endpoints a browser calls ──
  for (const [label, url] of [['SEP-10 /auth', webAuth], ['SEP-24 /info', `${transfer}/info`]] as const) {
    try {
      const pre = await get(url, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization,content-type' } });
      const c = corsVerdict(pre, origin); add(`${label} CORS preflight`, pre.status < 400 && c.ok, `HTTP ${pre.status}; ${c.detail}`);
    } catch (e) { add(`${label} CORS preflight`, false, (e as Error).message); }
  }

  // ── SEP-10 round trip, validated with stellar-sdk (readChallengeTx), not custom code ──
  try {
    const kp = Keypair.random();
    const cr = await get(`${webAuth}?account=${kp.publicKey()}&home_domain=${encodeURIComponent(homeDomain)}`);
    const { transaction } = (await cr.json()) as { transaction?: string };
    if (!add('SEP-10 challenge issued', cr.ok && !!transaction, `HTTP ${cr.status}`)) return out;
    const parsed = WebAuth.readChallengeTx(transaction!, signing, passphrase, homeDomain, new URL(webAuth).host);
    add('SEP-10 challenge valid (server-signed, correct domains, time bounds)', parsed.clientAccountID === kp.publicKey(), `client ${parsed.clientAccountID.slice(0, 6)}…`);
    const tx = TransactionBuilder.fromXDR(transaction!, passphrase); tx.sign(kp);
    const tr = await get(webAuth, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction: tx.toXDR() }) });
    const { token } = (await tr.json()) as { token?: string };
    add('SEP-10 token issued for signed challenge', tr.ok && !!token, `HTTP ${tr.status}`);
  } catch (e) { add('SEP-10 round trip', false, (e as Error).message); }

  // ── SEP-24 info ──
  try {
    const r = await get(`${transfer}/info`);
    const info = (await r.json()) as { deposit?: Record<string, unknown>; withdraw?: Record<string, unknown> };
    add('SEP-24 /info lists assets', r.ok && Object.keys(info.deposit ?? {}).length > 0, `deposit: ${Object.keys(info.deposit ?? {}).join(',') || 'none'}`);
    const c = corsVerdict(r, origin); add('SEP-24 /info CORS', c.ok, c.detail);
  } catch (e) { add('SEP-24 /info', false, (e as Error).message); }
  return out;
}

// CLI
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {   // pathToFileURL, so it also matches on Windows
  const [url, ...rest] = process.argv.slice(2);
  if (!url) { console.error('usage: probe-anchor <anchorBaseUrl> [--origin URL] [--network testnet|mainnet]'); process.exit(2); }
  const arg = (f: string) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : undefined; };
  probeAnchor(url, { origin: arg('--origin'), network: arg('--network') as 'testnet' | 'mainnet' | undefined }).then((checks) => {
    for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name} — ${c.detail}`);
    process.exit(checks.every((c) => c.ok) ? 0 : 1);
  });
}
