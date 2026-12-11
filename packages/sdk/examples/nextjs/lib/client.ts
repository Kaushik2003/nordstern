import { Nordstern } from '@nordstern/sdk';
import { config } from './config';

let client: Nordstern | undefined;

/** One SDK client for the page (browser only). Throws a readable error if the app is not configured. */
export function getClient(): Nordstern {
  if (!config.aggregatorUrl) throw new Error('Set NEXT_PUBLIC_NORDSTERN_AGGREGATOR_URL (see .env.example).');
  client ??= new Nordstern({ network: 'testnet', aggregatorUrl: config.aggregatorUrl, horizonUrl: config.horizonUrl, allowInsecureHttp: config.allowInsecureHttp, sorobanRpcUrl: config.passkey.rpcUrl });
  return client;
}
