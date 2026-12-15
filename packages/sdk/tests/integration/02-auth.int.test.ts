import { describe, expect, it } from 'vitest';
import { Session } from '../../src/index.js';
import { parseStellarToml } from '../../src/toml.js';
import { keypairWallet, liveConfig, makeClient, record, testKeypair } from './_env.js';

const cfg = liveConfig();
const kp = testKeypair(cfg);
const wallet = keypairWallet(kp);

describe('LIVE SEP-1 / SEP-10 (strict validation against the real anchor)', () => {
  it('SEP-10: the real anchor\'s challenge passes the SDK\'s full validation and yields a usable session', async () => {
    const ns = makeClient(cfg);
    const anchor = await ns.anchors.get(cfg.anchorId);
    const s = await ns.sessions.open({ anchorId: cfg.anchorId, wallet });
    expect(s).toBeInstanceOf(Session);
    expect(s).toMatchObject({ anchorId: cfg.anchorId, network: 'testnet', account: kp.publicKey(), homeDomain: anchor.homeDomain });
    expect(s.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(ns.sessions.get({ anchorId: cfg.anchorId, account: kp.publicKey() })).toBe(s);       // cached
    expect(() => s.authorizationFor('https://evil.example.com/')).toThrow();                     // token never leaves the anchor's host
    record('sep10', { account: kp.publicKey(), expiresAt: s.expiresAt, homeDomain: s.homeDomain });
  });

  it('stellar.toml: network, signing key and endpoints are all on the anchor\'s own domain (what the SDK requires)', async () => {
    const ns = makeClient(cfg);
    const anchor = await ns.anchors.get(cfg.anchorId);
    const res = await fetch(anchor.stellarTomlUrl, { headers: { Origin: 'https://app.example' }, redirect: 'error' });
    const toml = parseStellarToml(await res.text());
    expect(res.ok).toBe(true);
    expect(toml.networkPassphrase).toBe('Test SDF Network ; September 2015');
    for (const [name, v] of [['WEB_AUTH_ENDPOINT', toml.webAuthEndpoint], ['TRANSFER_SERVER_SEP0024', toml.transferServerSep24]] as const) {
      expect(v, `${name} missing`).toBeDefined();
      expect(new URL(v!).host, `${name} must be on ${anchor.homeDomain}`).toBe(anchor.homeDomain);
    }
    // Browser readiness (B6): a single, permissive Access-Control-Allow-Origin on the SEP-1 file.
    const acao = res.headers.get('access-control-allow-origin');
    record('stellarToml', { toml, acao, contentType: res.headers.get('content-type') });
    expect(acao, 'SEP-1 requires CORS on stellar.toml').toBeTruthy();
    expect(acao).not.toContain(',');
  });

  it('browser preflight on the SEP-10 and SEP-24 endpoints answers with exactly one allow-origin (B6)', async () => {
    const ns = makeClient(cfg);
    const anchor = await ns.anchors.get(cfg.anchorId);
    const toml = parseStellarToml(await (await fetch(anchor.stellarTomlUrl)).text());
    const out: Record<string, unknown> = {};
    for (const [name, url] of [['auth', toml.webAuthEndpoint!], ['sep24', `${toml.transferServerSep24}/transaction?id=x`]] as const) {
      const pre = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'https://app.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization,content-type' } });
      const acao = pre.headers.get('access-control-allow-origin');
      out[name] = { status: pre.status, acao, allowHeaders: pre.headers.get('access-control-allow-headers') };
      expect(pre.status, `${name} preflight`).toBeLessThan(400);
      expect(acao, `${name}: no Access-Control-Allow-Origin`).toBeTruthy();
      expect(acao, `${name}: duplicate ACAO — browsers reject it`).not.toContain(',');
      expect(String(pre.headers.get('access-control-allow-headers') ?? '').toLowerCase(), `${name}: must allow the Authorization header`).toMatch(/authorization|\*/);
    }
    record('cors', out);
  });
});
