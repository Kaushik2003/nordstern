import type { WalletAdapter } from '@nordstern/sdk';
import { config } from './config';

const TESTNET = 'Test SDF Network ; September 2015';
export interface Wallet { kind: 'freighter' | 'dev'; address: string; adapter: WalletAdapter }

/**
 * Freighter v6 reports problems in a `{ error }` field instead of throwing; this turns them into exceptions
 * (the SDK maps anything a wallet throws to `WalletRejectedError`) and refuses to sign on the wrong network.
 */
export async function connectFreighter(): Promise<Wallet> {
  const f = await import('@stellar/freighter-api');
  const conn = await f.isConnected();
  if (!conn.isConnected) throw new Error('Freighter is not installed or not available in this browser.');
  const access = await f.requestAccess();
  if (access.error) throw new Error(access.error.message ?? 'Freighter denied access');

  const adapter: WalletAdapter = {
    getPublicKey: async () => {
      const a = await f.getAddress();
      if (a.error || !a.address) throw new Error(a.error?.message ?? 'Freighter returned no address');
      return a.address;
    },
    signTransaction: async (xdr, { networkPassphrase, address }) => {
      const net = await f.getNetworkDetails();
      if (net.error || net.networkPassphrase !== networkPassphrase) throw new Error('Switch Freighter to the Test Network (testnet) and try again.');
      const r = await f.signTransaction(xdr, { networkPassphrase, address });
      if (r.error || !r.signedTxXdr) throw new Error(r.error?.message ?? 'Freighter did not sign');
      return r.signedTxXdr;
    },
  };
  return { kind: 'freighter', address: await adapter.getPublicKey(), adapter };
}

/**
 * DEV ONLY (NEXT_PUBLIC_ENABLE_DEV_WALLET=1): a throwaway key generated in this tab so the flow can be tried
 * against the dev simulator without a browser extension. It signs whatever the SDK hands it. NEVER use in production.
 */
export async function createDevWallet(): Promise<Wallet> {
  if (!config.devWallet) throw new Error('The dev wallet is disabled.');
  const { Keypair, TransactionBuilder } = await import('@stellar/stellar-sdk');
  const kp = Keypair.random();
  const adapter: WalletAdapter = {
    getPublicKey: async () => kp.publicKey(),
    signTransaction: async (xdr, { networkPassphrase }) => {
      if (networkPassphrase !== TESTNET) throw new Error('dev wallet signs testnet only');
      const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
  return { kind: 'dev', address: kp.publicKey(), adapter };
}
