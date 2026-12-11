import { describe, expect, it } from 'vitest';
import { DEFAULT_MAINNET_AGGREGATOR_URL, InvalidParameterError, NETWORK_PASSPHRASES, resolveConfig } from '../src/index.js';

describe('client config', () => {
  it('defaults to testnet but REQUIRES an explicit aggregator URL (the prod gateway is not assumed to serve testnet)', () => {
    expect(() => resolveConfig()).toThrow(/aggregatorUrl.*required for testnet/);
    expect(resolveConfig({ aggregatorUrl: 'https://agg.example.com' })).toEqual({
      network: 'testnet', networkPassphrase: NETWORK_PASSPHRASES.testnet, aggregatorUrl: 'https://agg.example.com',
      horizonUrl: 'https://horizon-testnet.stellar.org', sorobanRpcUrl: 'https://soroban-testnet.stellar.org', baseFeeStroops: 100 });
  });
  it('mainnet requires an explicit opt-in (real money), then defaults to the public gateway', () => {
    expect(() => resolveConfig({ network: 'mainnet' })).toThrow(/allowMainnet/);
    expect(() => resolveConfig({ network: 'mainnet', allowMainnet: false })).toThrow(InvalidParameterError);
    const c = resolveConfig({ network: 'mainnet', allowMainnet: true });
    expect(c).toMatchObject({ networkPassphrase: NETWORK_PASSPHRASES.mainnet, aggregatorUrl: DEFAULT_MAINNET_AGGREGATOR_URL });
  });
  it('rejects unknown networks (no silent fallthrough to a real one)', () => {
    expect(() => resolveConfig({ network: 'public' as never, aggregatorUrl: 'https://a.example.com' })).toThrow(/Unknown network/);
  });
  it('aggregatorUrl override is honoured on mainnet too', () => {
    expect(resolveConfig({ network: 'mainnet', allowMainnet: true, aggregatorUrl: 'https://agg.example.com' }).aggregatorUrl).toBe('https://agg.example.com');
  });
  it('Horizon defaults per network and is overridable', () => {
    expect(resolveConfig({ network: 'mainnet', allowMainnet: true }).horizonUrl).toBe('https://horizon.stellar.org');
    expect(resolveConfig({ aggregatorUrl: 'https://a.example.com', horizonUrl: 'https://h.example.com' }).horizonUrl).toBe('https://h.example.com');
  });
  it('the fee the SDK will pay is bounded (100..100000 stroops/op, integers only)', () => {
    const base = { aggregatorUrl: 'https://a.example.com' };
    expect(resolveConfig({ ...base, baseFeeStroops: 5000 }).baseFeeStroops).toBe(5000);
    for (const bad of [99, 100_001, 150.5, NaN, -1]) expect(() => resolveConfig({ ...base, baseFeeStroops: bad })).toThrow(InvalidParameterError);
  });
});
