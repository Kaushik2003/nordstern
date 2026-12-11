import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.AGGREGATOR_URL = 'http://aggregator.test:3005';
  process.env.AGGREGATOR_SERVICE_SECRET = 'agg-secret';
  process.env.STELLAR_NETWORK = 'TESTNET';
});

import { provisionerService } from '../provisioner.service.js';

// Contract test for the platform-api → aggregator registration request. fetch is stubbed (the
// aggregator side of this contract is covered by anchor-template/aggregator-service's
// integration suite, which runs the real validation against real Postgres).
describe('registerWithAggregator', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('authenticates, declares the network, and registers the BARE home domain (no stale "sep." host)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '' });
    vi.stubGlobal('fetch', fetchMock);
    await provisionerService.registerWithAggregator(
      { slug: 'acme', homeDomain: 'acme.nordstern.live', assetCode: 'USDC', assetIssuer: 'GISSUER' } as any, 'Acme Pay');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://aggregator.test:3005/anchors');
    expect(init.headers['x-service-secret']).toBe('agg-secret');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      id: 'acme', domain: 'acme.nordstern.live', network: 'testnet', api_url: 'http://business-server-acme:3000',
      capabilities: { supportedAssets: ['USDC'], supportedRails: ['UPI'], assetIssuer: 'GISSUER' },
    });
  });

  it('surfaces aggregator rejection (so provisioning does not silently skip registration)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => 'Unauthorized' }));
    await expect(provisionerService.registerWithAggregator({ slug: 'a', homeDomain: 'a.x.io' } as any, 'A'))
      .rejects.toThrow(/aggregator registration failed \(401\)/);
  });
});
