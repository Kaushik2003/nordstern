import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Keypair, type Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { Nordstern, type WalletAdapter } from '../../src/index.js';

/**
 * Configuration for the REAL-network integration suite. Everything comes from the environment so the same
 * tests run against a deployed testnet stack or the loopback dev simulator (tools/sim.ts).
 */
export interface LiveConfig {
  aggregatorUrl: string;
  anchorId: string;
  rail: string;
  horizonUrl?: string;
  allowInsecureHttp: boolean;
  secret?: string;
  buyInr: string;
  sellAsset: string;
  /** Only the dev simulator has this (it can "complete" the interactive step). A real anchor never does. */
  simControlUrl?: string;
  e2eWithdrawalTx?: string;
  allowPayment: boolean;
}

export const REQUIRED = ['NORDSTERN_AGGREGATOR_URL', 'NORDSTERN_ANCHOR_ID'] as const;

export const HELP = `
Integration tests need a target. Set at least:
  NORDSTERN_AGGREGATOR_URL   e.g. https://api.example.com/aggregator   (a Nordstern aggregator serving TESTNET)
  NORDSTERN_ANCHOR_ID        the provisioned anchor to test, e.g. acme
Optional:
  NORDSTERN_HORIZON_URL      default: public SDF testnet Horizon
  NORDSTERN_ALLOW_INSECURE_HTTP=1   dev stacks served over plain http on non-localhost hosts
  NORDSTERN_RAIL=UPI  NORDSTERN_BUY_INR=1000  NORDSTERN_SELL_ASSET=10
  NORDSTERN_TEST_SECRET      a TESTNET secret key (S...) for the wallet; a random one is used if unset
  NORDSTERN_E2E_WITHDRAWAL_TX + NORDSTERN_ALLOW_PAYMENT=1   to pay a withdrawal whose interactive step you completed by hand (moves testnet funds)
Against the dev simulator instead:  npm run test:integration:sim
See tests/integration/README.md.
`;

export function liveConfig(env: NodeJS.ProcessEnv = process.env): LiveConfig {
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing ${missing.join(', ')}.\n${HELP}`);
  return {
    aggregatorUrl: env.NORDSTERN_AGGREGATOR_URL!, anchorId: env.NORDSTERN_ANCHOR_ID!, rail: env.NORDSTERN_RAIL ?? 'UPI',
    horizonUrl: env.NORDSTERN_HORIZON_URL || undefined, allowInsecureHttp: env.NORDSTERN_ALLOW_INSECURE_HTTP === '1',
    secret: env.NORDSTERN_TEST_SECRET || undefined, buyInr: env.NORDSTERN_BUY_INR ?? '1000', sellAsset: env.NORDSTERN_SELL_ASSET ?? '10',
    simControlUrl: env.NORDSTERN_SIM_CONTROL_URL || undefined, e2eWithdrawalTx: env.NORDSTERN_E2E_WITHDRAWAL_TX || undefined,
    allowPayment: env.NORDSTERN_ALLOW_PAYMENT === '1',
  };
}

export const makeClient = (c: LiveConfig, extra: Record<string, unknown> = {}) =>
  new Nordstern({ network: 'testnet', aggregatorUrl: c.aggregatorUrl, horizonUrl: c.horizonUrl, allowInsecureHttp: c.allowInsecureHttp, timeoutMs: 20_000, ...extra });

/** A test wallet backed by a Keypair. Test code only: the SDK itself never handles secret keys. */
export function keypairWallet(kp: Keypair): WalletAdapter {
  return {
    getPublicKey: async () => kp.publicKey(),
    signTransaction: async (xdr, o) => { const tx = TransactionBuilder.fromXDR(xdr, o.networkPassphrase) as Transaction; tx.sign(kp); return tx.toXDR(); },
  };
}
export const testKeypair = (c: LiveConfig) => (c.secret ? Keypair.fromSecret(c.secret) : Keypair.random());

// ── B6 observations: what the REAL anchor actually did, for a human to review ──
const REPORT = fileURLToPath(new URL('./b6-report.json', import.meta.url));
export function record(section: string, data: unknown) {
  const cur = existsSync(REPORT) ? JSON.parse(readFileSync(REPORT, 'utf8')) : {};
  // Stamp where the data came from, so simulator output can never be mistaken for a live observation.
  const sim = !!process.env.NORDSTERN_SIM_CONTROL_URL;
  if (cur._target && (cur._target !== process.env.NORDSTERN_AGGREGATOR_URL)) for (const k of Object.keys(cur)) delete cur[k];   // a different target starts a fresh report
  cur._target = process.env.NORDSTERN_AGGREGATOR_URL; cur._SIMULATOR_NOT_B6 = sim; cur[section] = data; cur._updatedAt = new Date().toISOString();
  writeFileSync(REPORT, JSON.stringify(cur, null, 2));
}
