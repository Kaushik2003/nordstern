import * as Wallet from '@/lib/wallet';
import { sep10Challenge, sep10Submit } from '@/lib/api';
import { connectPasskey, isContractAddress, passkeyAvailableOnDevice, sep45Authorize } from '@/lib/passkey';

// ── Settlement seam (future-proof) ──────────────────────────────────────────────
// Blockchain settlement needs the destination wallet to authorise the transfer. Today
// that is the CUSTOMER'S OWN wallet (self-custodial) — presented in the UI as a "secure
// confirmation", never as SEP-10/Stellar. A future Managed Wallet Service can implement
// this SAME interface server-side (provisioning + signing on the customer's behalf after
// KYC) so the Buy/Sell screens never change. Swap `settler` and the UI is untouched.

export interface SettlementSession {
  walletAddress: string;
  token: string; // opaque anchor session used to move money for this wallet
}

export interface Settler {
  readonly kind: 'self-custodial' | 'managed';
  /** Connect a wallet the customer controls; resolves to its address. */
  connect(): Promise<string>;
  /** True if a wallet is already available without a prompt. */
  available(): Promise<string | null>;
  /** Authorise a settlement for a wallet (the "secure confirmation" step). */
  authorize(walletAddress: string): Promise<SettlementSession>;
}

// Self-custodial: the customer's wallet extension signs. All blockchain wording is hidden;
// the caller shows "Confirm securely in your wallet".
const selfCustodialSettler: Settler = {
  kind: 'self-custodial',
  connect: () => Wallet.connect(),
  available: () => Wallet.checkConnected(),
  async authorize(walletAddress: string): Promise<SettlementSession> {
    const challenge = await sep10Challenge(walletAddress);
    const signed = await Wallet.signTransaction(challenge); // the secure confirmation
    const token = await sep10Submit(signed);
    return { walletAddress, token };
  },
};

// The active settler. Replace with a ManagedWalletSettler later — nothing else changes.
export const settler: Settler = selfCustodialSettler;

// Passkey smart wallet (testnet only): a contract account. SEP-45 login; DEPOSITS only (selling/withdrawals use a classic wallet).
export const passkeySettler: Settler = {
  kind: 'self-custodial',
  connect: () => connectPasskey(false).catch(() => connectPasskey(true)),
  available: () => passkeyAvailableOnDevice(),
  async authorize(walletAddress: string): Promise<SettlementSession> {
    if (!isContractAddress(walletAddress)) throw new Error('Not a smart wallet address');
    return { walletAddress, token: await sep45Authorize(walletAddress) };
  },
};
