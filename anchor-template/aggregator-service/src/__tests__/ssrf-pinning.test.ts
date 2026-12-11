import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { delete process.env.ALLOW_PRIVATE_ANCHOR_HOSTS; process.env.STELLAR_NETWORK = 'TESTNET'; });

import { fetch as undiciFetch } from 'undici';
import { pinnedAgent, pinnedLookup, resolvePublic, safeFetch } from '../security.js';

// Self-signed cert for a hostname that does NOT resolve in DNS (anchor.test) — so reaching the
// server at all proves the connection used the PINNED address, and a successful TLS handshake
// proves hostname verification still ran against the URL's hostname.
function makeCert(dir: string, cn: string) {
  const key = path.join(dir, `${cn}.key`), crt = path.join(dir, `${cn}.crt`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1',
    '-subj', `/CN=${cn}`, '-addext', `subjectAltName=DNS:${cn}`], { stdio: 'ignore' });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
}

describe('SSRF: DNS rebinding is closed by connection pinning', () => {
  let dir: string; let server: https.Server; let port: number;
  let cert: { key: Buffer; cert: Buffer };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agg-tls-'));
    cert = makeCert(dir, 'anchor.test');
    server = https.createServer(cert, (_req, res) => res.end('pinned-ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });

  it('connects to the PINNED address even though the hostname does not resolve (no second DNS lookup)', async () => {
    const agent = pinnedAgent([{ address: '127.0.0.1', family: 4 }], { ca: cert.cert });
    const res = await undiciFetch(`https://anchor.test:${port}/`, { dispatcher: agent });
    expect(await res.text()).toBe('pinned-ok');
  });

  it('still verifies the TLS certificate against the URL hostname (pinning does not weaken TLS)', async () => {
    const wrong = makeCert(dir, 'other.test'); // right IP, cert for a different name
    const s2 = https.createServer(wrong, (_q, r) => r.end('x'));
    await new Promise<void>((r) => s2.listen(0, '127.0.0.1', r));
    try {
      const agent = pinnedAgent([{ address: '127.0.0.1', family: 4 }], { ca: wrong.cert });
      await expect(undiciFetch(`https://anchor.test:${(s2.address() as AddressInfo).port}/`, { dispatcher: agent })).rejects.toThrow();
    } finally { await new Promise((r) => s2.close(r)); }
  });

  it('a rebinding resolver (public first, private next) cannot redirect the connection: validation is on the FIRST answer only', async () => {
    let calls = 0;
    const rebinding = async () => (calls++ === 0 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '169.254.169.254', family: 4 }]);
    const addrs = await resolvePublic('evil.example', rebinding);
    expect(addrs).toEqual([{ address: '93.184.216.34', family: 4 }]);
    // The lookup built from that answer can ONLY ever yield the validated address:
    const seen: string[] = [];
    const lookup = pinnedLookup(addrs);
    lookup('evil.example', {}, (_e, a: string) => seen.push(a));
    lookup('evil.example', { all: true }, (_e, a: Array<{ address: string }>) => seen.push(a[0].address));
    expect(new Set(seen)).toEqual(new Set(['93.184.216.34']));
    expect(calls).toBe(1); // resolved exactly once
  });

  it('rejects when ANY resolved address is private (mixed public+private answer)', async () => {
    await expect(resolvePublic('mixed.example', async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.7', family: 4 }])).rejects.toThrow(/non-public/);
    await expect(resolvePublic('v6.example', async () => [{ address: '::ffff:127.0.0.1', family: 6 }])).rejects.toThrow(/non-public/);
    await expect(resolvePublic('empty.example', async () => [])).rejects.toThrow(/non-public/);
  });

  it('safeFetch refuses a hostname that resolves private, and never reaches the network', async () => {
    const resolver = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }]);
    await expect(safeFetch(`https://anchor.test:${port}/`, {}, { resolver, tls: { ca: cert.cert } })).rejects.toThrow(/non-public/);
    expect(resolver).toHaveBeenCalledTimes(1);
  });
});
