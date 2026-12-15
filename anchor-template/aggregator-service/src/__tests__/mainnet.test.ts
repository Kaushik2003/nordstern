import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.STELLAR_NETWORK = 'PUBLIC';
  process.env.ALLOW_PRIVATE_ANCHOR_HOSTS = 'true'; // must be IGNORED on mainnet
  delete process.env.AGGREGATOR_SERVICE_SECRET;
});

import * as cfg from '../config.js';
import * as sec from '../security.js';

describe('mainnet hardening', () => {
  it('ignores ALLOW_PRIVATE_ANCHOR_HOSTS', () => {
    expect(cfg.NETWORK).toBe('mainnet');
    expect(cfg.ALLOW_PRIVATE_ANCHOR_HOSTS).toBe(false);
    expect(() => sec.validateApiUrl('http://localhost:3000', 'a')).toThrow();
  });
  it('refuses to boot without a strong registration secret', () => {
    expect(() => sec.assertBootConfig()).toThrow(/AGGREGATOR_SERVICE_SECRET/);
  });
  it('rejects a testnet anchor', () => {
    expect(() => sec.validateNetwork('testnet')).toThrow(/network mismatch/);
  });
});
