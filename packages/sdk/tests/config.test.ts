import { describe, expect, it } from 'vitest';
import { DEFAULT_AGGREGATOR_URL, InvalidParameterError, NETWORK_PASSPHRASES, resolveConfig } from '../src/index.js';

describe('client config', () => {
  it('defaults to testnet', () => {
    expect(resolveConfig()).toEqual({ network: 'testnet', networkPassphrase: NETWORK_PASSPHRASES.testnet, aggregatorUrl: DEFAULT_AGGREGATOR_URL });
  });
  it('mainnet requires an explicit opt-in (real money)', () => {
    expect(() => resolveConfig({ network: 'mainnet' })).toThrow(/allowMainnet/);
    expect(() => resolveConfig({ network: 'mainnet', allowMainnet: false })).toThrow(InvalidParameterError);
    expect(resolveConfig({ network: 'mainnet', allowMainnet: true }).networkPassphrase).toBe(NETWORK_PASSPHRASES.mainnet);
  });
  it('rejects unknown networks (no silent fallthrough to a real one)', () => {
    expect(() => resolveConfig({ network: 'public' as never })).toThrow(/Unknown network/);
  });
  it('aggregatorUrl override is honoured', () => {
    expect(resolveConfig({ aggregatorUrl: 'https://agg.example.com' }).aggregatorUrl).toBe('https://agg.example.com');
  });
});
