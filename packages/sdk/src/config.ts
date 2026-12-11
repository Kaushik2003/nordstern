import { InvalidParameterError } from './errors.js';

export type NetworkName = 'testnet' | 'mainnet';

export const NETWORK_PASSPHRASES: Record<NetworkName, string> = {
  testnet: 'Test SDF Network ; September 2015',
  mainnet: 'Public Global Stellar Network ; September 2015',
};

/**
 * Nordstern's public aggregator gateway (serves only /v1/*, read-only). Which Stellar network
 * a given deployment serves is decided server-side; the SDK verifies the `network` the API
 * reports against the one configured here and refuses to proceed on a mismatch.
 */
export const DEFAULT_AGGREGATOR_URL = 'https://api.nordstern.live/aggregator';

export interface ClientOptions {
  /** Defaults to `testnet`. */
  network?: NetworkName;
  /** Real money. Must be set explicitly to use `network: 'mainnet'`. */
  allowMainnet?: boolean;
  /** Override the aggregator base URL (self-hosting, staging). */
  aggregatorUrl?: string;
  /** Allow plain http to a non-local host. Off by default; never enable in production. */
  allowInsecureHttp?: boolean;
  /** Custom fetch (tests, React Native, proxies). Defaults to `globalThis.fetch`. */
  fetch?: typeof fetch;
  /** Per-attempt timeout in ms. Default 10000. */
  timeoutMs?: number;
  /** Max automatic retries for SAFE (read) requests. Default 2. Writes are never retried. */
  maxRetries?: number;
}

export interface ResolvedConfig {
  network: NetworkName;
  networkPassphrase: string;
  aggregatorUrl: string;
}

export function resolveConfig(opts: ClientOptions = {}): ResolvedConfig {
  const network = opts.network ?? 'testnet';
  if (network !== 'testnet' && network !== 'mainnet') {
    throw new InvalidParameterError(`Unknown network "${String(network)}" (expected "testnet" or "mainnet")`);
  }
  if (network === 'mainnet' && opts.allowMainnet !== true) {
    throw new InvalidParameterError('mainnet moves real money and is disabled by default: pass { allowMainnet: true } to opt in');
  }
  return { network, networkPassphrase: NETWORK_PASSPHRASES[network], aggregatorUrl: opts.aggregatorUrl ?? DEFAULT_AGGREGATOR_URL };
}
