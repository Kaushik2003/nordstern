import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Config is read at import → set env first. Private hosts are NOT allowed here (production-like).
vi.hoisted(() => {
  process.env.STELLAR_NETWORK = 'TESTNET';
  process.env.AGGREGATOR_SERVICE_SECRET = 'test-secret-value';
  delete process.env.ALLOW_PRIVATE_ANCHOR_HOSTS;
});

import * as sec from '../security.js';
import { createApp } from '../app.js';
import { serve } from './_harness.js';

const GOOD = {
  id: 'acme', name: 'Acme', domain: 'acme.anchors.example.com', api_url: 'http://business-server-acme:3000',
  capabilities: { supportedAssets: ['USDC'], supportedRails: ['UPI'] },
};

describe('address classification', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])(
    'treats %s as private', (ip) => expect(sec.isPrivateIp(ip)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])('treats %s as public', (ip) => expect(sec.isPrivateIp(ip)).toBe(false));
});

describe('registration validation (production-like: private hosts disallowed)', () => {
  it('accepts a normal public domain and the anchor\'s OWN internal business-server', () => {
    expect(sec.validateDomain('Acme.Anchors.Example.com')).toBe('acme.anchors.example.com');
    expect(sec.validateApiUrl('http://business-server-acme:3000', 'acme')).toBe('http://business-server-acme:3000');
    expect(sec.validateApiUrl('https://biz.example.com', 'acme')).toBe('https://biz.example.com');
  });
  it.each([
    'http://localhost:3000', 'http://127.0.0.1:3000', 'http://169.254.169.254/latest/meta-data', 'http://[::1]:3000',
    'http://10.0.0.5:3000', 'http://user:pw@biz.example.com', 'ftp://biz.example.com', 'file:///etc/passwd',
    'http://biz.example.com',            // plain http to a public host
    'http://business-server-other:3000', // another anchor's internal name
    'http://business-server-acme:9999',  // right host, wrong port
    'http://postgres:5432', 'http://db', 'http://platform-api:4000', 'not a url',
  ])('rejects api_url %s', (u) => expect(() => sec.validateApiUrl(u, 'acme')).toThrow(sec.ValidationError));
  it.each(['localhost', '127.0.0.1', 'evil.com/path', 'http://evil.com', 'user@evil.com', 'a b.com', 'x.local', 'x.internal', '-bad.com', 'bad-.com', '', 'single'])(
    'rejects domain %j', (d) => expect(() => sec.validateDomain(d)).toThrow(sec.ValidationError));
  it('rejects bad ids, assets and issuers', () => {
    for (const id of ['', 'A', 'a b', '-a', 'a-', 'a'.repeat(51), '../x', 'x;drop']) expect(() => sec.validateAnchorId(id)).toThrow();
    expect(sec.validateAnchorId('a')).toBe('a');
    expect(() => sec.validateCapabilities({ supportedAssets: ['US DC'] })).toThrow();
    expect(() => sec.validateCapabilities({ supportedAssets: 'USDC' })).toThrow();
    expect(() => sec.validateCapabilities({ assetIssuer: 'GNOTAKEY' })).toThrow();
    expect(() => sec.validateCapabilities({ assetIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' })).not.toThrow();
  });
  it('rejects cross-network registration but accepts omitted (legacy) / matching network', () => {
    expect(() => sec.validateNetwork('mainnet')).toThrow(/network mismatch/);
    expect(sec.validateNetwork(undefined)).toBe('testnet');
    expect(sec.validateNetwork('testnet')).toBe('testnet');
  });
});

describe('safeFetch (SSRF guard on outbound anchor fetches)', () => {
  it('refuses private targets, plain http, and IP-literal metadata endpoints without connecting', async () => {
    await expect(sec.safeFetch('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/non-https/);
    await expect(sec.safeFetch('https://169.254.169.254/')).rejects.toThrow(/non-public/);
    await expect(sec.safeFetch('https://127.0.0.1:1/')).rejects.toThrow(/non-public/);
    await expect(sec.safeFetch('https://[::1]/')).rejects.toThrow(/non-public/);
    await expect(sec.safeFetch('http://business-server-evil:3000/', {}, { anchorId: 'acme' })).rejects.toThrow(/non-https/);
  });
});

describe('POST /anchors — auth + validation over HTTP', () => {
  let srv: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => { srv = await serve(createApp()); });
  afterAll(() => srv.close());
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${srv.url}/anchors`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it('401 without / with a wrong secret (registration is no longer open)', async () => {
    expect((await post(GOOD)).status).toBe(401);
    expect((await post(GOOD, { 'x-service-secret': 'nope' })).status).toBe(401);
    expect((await post(GOOD, { authorization: 'Bearer nope' })).status).toBe(401);
  });
  it('400 for malicious endpoints even with the right secret', async () => {
    const h = { 'x-service-secret': 'test-secret-value' };
    for (const bad of [
      { ...GOOD, api_url: 'http://169.254.169.254/' }, { ...GOOD, api_url: 'http://localhost:5432' },
      { ...GOOD, domain: 'evil.com/x' }, { ...GOOD, domain: '127.0.0.1' }, { ...GOOD, network: 'mainnet' },
      { ...GOOD, capabilities: { assetIssuer: 'junk' } }, { ...GOOD, id: 'a b' },
    ]) {
      const r = await post(bad, h);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });
  it('legacy GET routes are not exposed to CORS preflight (only /v1 is public)', async () => {
    const r = await fetch(`${srv.url}/anchors`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });
});
