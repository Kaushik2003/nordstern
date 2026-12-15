import { InvalidParameterError } from './errors.js';

export type NetworkName = 'testnet' | 'mainnet';

export const NETWORK_PASSPHRASES: Record<NetworkName, string> = {
  testnet: 'Test SDF Network ; September 2015',
  mainnet: 'Public Global Stellar Network ; September 2015',
};

/**
 * Nordstern's public aggregator gateway. Used ONLY as the default for `mainnet`; `testnet`
 * has no default and must be pointed at a testnet aggregator explicitly — we do not assume the
 * production gateway serves testnet. Either way the network the API reports is verified against
 * the configured one on every response (see `NetworkMismatchError`).
 */
export const DEFAULT_MAINNET_AGGREGATOR_URL = 'https://api.nordstern.live/aggregator';

export const DEFAULT_HORIZON_URLS: Record<NetworkName, string> = {
  testnet: 'https://horizon-testnet.stellar.org',
  mainnet: 'https://horizon.stellar.org',
};
/** Stellar's minimum fee per operation, in stroops. */
export const BASE_FEE_STROOPS = 100;
/** Hard ceiling on what the SDK will ever pay per operation (0.01 XLM). */
export const MAX_FEE_STROOPS = 100_000;

export const networkFromPassphrase = (p: string | undefined): NetworkName | undefined =>
  p === NETWORK_PASSPHRASES.testnet ? 'testnet' : p === NETWORK_PASSPHRASES.mainnet ? 'mainnet' : undefined;

export interface ClientOptions {
  /** Defaults to `testnet`. */
  network?: NetworkName;
  /** Real money. Must be set explicitly to use `network: 'mainnet'`. */
  allowMainnet?: boolean;
  /** Aggregator base URL. REQUIRED for `testnet`; defaults to the public gateway for `mainnet`. */
  aggregatorUrl?: string;
  /** Allow plain http to a non-local host. Off by default; never enable in production. */
  allowInsecureHttp?: boolean;
  /** Custom fetch (tests, React Native, proxies). Defaults to `globalThis.fetch`. */
  fetch?: typeof fetch;
  /** Per-attempt timeout in ms. Default 10000. */
  timeoutMs?: number;
  /** Max automatic retries for SAFE (read) requests. Default 2. Writes are never retried. */
  maxRetries?: number;
  /** Horizon base URL (defaults to the public SDF Horizon for the network). Its network passphrase is verified before use. */
  horizonUrl?: string;
  /** Soroban RPC URL, used ONLY by SEP-45 (contract-account login) to check the challenge's expiry ledger and simulate its footprint. Defaults to the public SDF testnet RPC; required on mainnet. */
  sorobanRpcUrl?: string;
  /** Fee per operation, in stroops, for transactions the SDK builds. Default 100; capped at 100000. */
  baseFeeStroops?: number;
  /** Sleep (test seam). */
  sleep?: (ms: number) => Promise<void>;
  /** Clock (ms since epoch). Test seam for expiry/time-bound logic; leave unset in production. */
  now?: () => number;
}

export interface ResolvedConfig {
  network: NetworkName;
  networkPassphrase: string;
  aggregatorUrl: string;
  horizonUrl: string;
  sorobanRpcUrl?: string;
  baseFeeStroops: number;
}

export function resolveConfig(opts: ClientOptions = {}): ResolvedConfig {
  const network = opts.network ?? 'testnet';
  if (network !== 'testnet' && network !== 'mainnet') {
    throw new InvalidParameterError(`Unknown network "${String(network)}" (expected "testnet" or "mainnet")`);
  }
  if (network === 'mainnet' && opts.allowMainnet !== true) {
    throw new InvalidParameterError('mainnet moves real money and is disabled by default: pass { allowMainnet: true } to opt in');
  }
  const aggregatorUrl = opts.aggregatorUrl ?? (network === 'mainnet' ? DEFAULT_MAINNET_AGGREGATOR_URL : undefined);
  if (!aggregatorUrl) {
    throw new InvalidParameterError('`aggregatorUrl` is required for testnet: point it at a Nordstern aggregator that serves testnet (the production gateway is not assumed to)');
  }
  const baseFeeStroops = opts.baseFeeStroops ?? BASE_FEE_STROOPS;
  if (!Number.isInteger(baseFeeStroops) || baseFeeStroops < BASE_FEE_STROOPS || baseFeeStroops > MAX_FEE_STROOPS) {
    throw new InvalidParameterError(`baseFeeStroops must be an integer between ${BASE_FEE_STROOPS} and ${MAX_FEE_STROOPS}`);
  }
  return { network, networkPassphrase: NETWORK_PASSPHRASES[network], aggregatorUrl, horizonUrl: opts.horizonUrl ?? DEFAULT_HORIZON_URLS[network], sorobanRpcUrl: opts.sorobanRpcUrl ?? (network === 'testnet' ? 'https://soroban-testnet.stellar.org' : undefined), baseFeeStroops };
}
