import { describe, expect, it } from 'vitest';
import { InvalidParameterError, InvalidResponseError, NetworkMismatchError, NotFoundError, Nordstern, AbortedError } from '../src/index.js';
import { AGG, ISSUER, OTHER_ISSUER, USDC, json, mockClient, wireAnchor } from './_fixtures.js';
import { stellarAsset } from '../src/index.js';

const list = (anchors: unknown[], network = 'testnet') => json(200, { network, anchors });

describe('anchors.list', () => {
  it('returns typed anchors and sends only server-side filters', async () => {
    const { ns, calls } = mockClient(() => list([wireAnchor()]));
    const [a] = await ns.anchors.list({ asset: USDC, rail: 'UPI', region: 'India' });
    expect(a).toMatchObject({ id: 'acme', homeDomain: 'acme.anchors.example.com', network: 'testnet', available: true, assets: [{ code: 'USDC', issuer: ISSUER }] });
    expect(calls[0]!.url.pathname).toBe('/v1/anchors');
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ asset: 'USDC', rail: 'UPI', region: 'India' });
  });
  it('enforces FULL asset identity client-side (same ticker, other issuer is excluded)', async () => {
    const other = wireAnchor({ id: 'other', assets: [{ code: 'USDC', issuer: OTHER_ISSUER }] });
    const unknownIssuer = wireAnchor({ id: 'noissuer', assets: [{ code: 'USDC' }] });
    const { ns } = mockClient(() => list([wireAnchor(), other, unknownIssuer]));
    expect((await ns.anchors.list({ asset: USDC })).map((a) => a.id)).toEqual(['acme']);
    expect((await ns.anchors.list({ asset: stellarAsset('USDC', OTHER_ISSUER) })).map((a) => a.id)).toEqual(['other']);
    expect((await ns.anchors.list()).map((a) => a.id)).toEqual(['acme', 'other', 'noissuer']); // unfiltered: issuer unknown is surfaced, not invented
    expect((await ns.anchors.list())[2]!.assets[0]).toEqual({ code: 'USDC' });
  });

  describe('network consistency', () => {
    it('throws NetworkMismatchError if the gateway serves a different network', async () => {
      const { ns } = mockClient(() => list([wireAnchor({ network: 'mainnet' })], 'mainnet'));
      await expect(ns.anchors.list()).rejects.toBeInstanceOf(NetworkMismatchError);
    });
    it('…or if a single anchor row is on another network', async () => {
      const { ns } = mockClient(() => list([wireAnchor(), wireAnchor({ id: 'sneaky', network: 'mainnet' })]));
      const e: any = await ns.anchors.list().catch((x) => x);
      expect(e).toBeInstanceOf(NetworkMismatchError);
      expect(e).toMatchObject({ expected: 'testnet', actual: 'mainnet', code: 'network_mismatch' });
    });
  });

  describe('runtime response validation (types alone are not enough)', () => {
    const cases: Array<[string, unknown]> = [
      ['not an object', 'oops'],
      ['missing anchors', { network: 'testnet' }],
      ['missing network', { anchors: [] }],
      ['anchor missing homeDomain', { network: 'testnet', anchors: [(() => { const a: any = wireAnchor(); delete a.homeDomain; return a; })()] }],
      ['wrong type: available', { network: 'testnet', anchors: [wireAnchor({ available: 'yes' })] }],
      ['bad issuer shape', { network: 'testnet', anchors: [wireAnchor({ assets: [{ code: 'USDC', issuer: 'nope' }] })] }],
      ['bad id', { network: 'testnet', anchors: [wireAnchor({ id: '../etc' })] }],
      ['limits.source invented', { network: 'testnet', anchors: [wireAnchor({ limits: { min: null, max: null, source: 'trust-me' } })] }],
      ['negative limit', { network: 'testnet', anchors: [wireAnchor({ limits: { min: '-1', max: null, source: 'anchor' } })] }],
    ];
    it.each(cases)('rejects: %s', async (_n, body) => {
      const { ns } = mockClient(() => json(200, body));
      await expect(ns.anchors.list()).rejects.toBeInstanceOf(InvalidResponseError);
    });
    it('binds stellarTomlUrl to the anchor\'s own home domain (a swapped URL cannot redirect SEP traffic)', async () => {
      for (const url of ['https://evil.example.com/.well-known/stellar.toml', 'https://acme.anchors.example.com/other.toml', 'https://u:p@acme.anchors.example.com/.well-known/stellar.toml', 'https://acme.anchors.example.com/.well-known/stellar.toml?x=1', 'javascript:alert(1)', 'ftp://acme.anchors.example.com/.well-known/stellar.toml']) {
        const { ns } = mockClient(() => list([wireAnchor({ stellarTomlUrl: url })]));
        await expect(ns.anchors.list(), url).rejects.toBeInstanceOf(InvalidResponseError);
      }
    });
    it('error text names field paths but never echoes (possibly hostile) values', async () => {
      const { ns } = mockClient(() => list([wireAnchor({ name: 'x'.repeat(500), id: 'EVIL<script>' })]));
      const e: any = await ns.anchors.list().catch((x) => x);
      expect(e.message).toMatch(/invalid: .*anchors\.0\./);
      expect(e.message).not.toContain('EVIL');
    });
  });
});

describe('anchors.get', () => {
  it('fetches one anchor and verifies identity + network', async () => {
    const { ns, calls } = mockClient(() => json(200, wireAnchor()));
    expect((await ns.anchors.get('acme')).name).toBe('Acme Pay');
    expect(calls[0]!.url.pathname).toBe('/v1/anchors/acme');
  });
  it('rejects a response for a DIFFERENT anchor than asked', async () => {
    const { ns } = mockClient(() => json(200, wireAnchor({ id: 'evil' })));
    await expect(ns.anchors.get('acme')).rejects.toBeInstanceOf(InvalidResponseError);
  });
  it('rejects path-injection ids before any request, and maps 404', async () => {
    const { ns, calls } = mockClient(() => json(404, { error: { code: 'anchor_not_found', message: 'Anchor not found' } }));
    for (const bad of ['../x', 'a/b', 'A', '', 'a b', '?x=1']) await expect(ns.anchors.get(bad)).rejects.toBeInstanceOf(InvalidParameterError);
    expect(calls).toHaveLength(0);
    await expect(ns.anchors.get('nope')).rejects.toBeInstanceOf(NotFoundError);
  });
  it('mismatched network on get → NetworkMismatchError', async () => {
    const { ns } = mockClient(() => json(200, wireAnchor({ network: 'mainnet' })));
    await expect(ns.anchors.get('acme')).rejects.toBeInstanceOf(NetworkMismatchError);
  });
  it('honours AbortSignal', async () => {
    const ac = new AbortController(); ac.abort();
    const { ns, calls } = mockClient(() => list([]));
    await expect(ns.anchors.list({ signal: ac.signal })).rejects.toBeInstanceOf(AbortedError);
    expect(calls).toHaveLength(0);
  });
});

describe('client construction', () => {
  it('needs an aggregatorUrl on testnet, and https unless local', () => {
    expect(() => new Nordstern()).toThrow(/aggregatorUrl/);
    expect(() => new Nordstern({ aggregatorUrl: 'http://agg.example.com' })).toThrow(InvalidParameterError);
    expect(new Nordstern({ aggregatorUrl: 'http://localhost:3005' }).config.network).toBe('testnet');
    expect(new Nordstern({ aggregatorUrl: AGG }).config.aggregatorUrl).toBe(AGG);
  });
  it('config is frozen', () => {
    expect(Object.isFrozen(new Nordstern({ aggregatorUrl: AGG }).config)).toBe(true);
  });
});
