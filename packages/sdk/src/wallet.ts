/**
 * The only thing the SDK needs from a wallet. The SDK NEVER sees or asks for a private key: it
 * hands the wallet a transaction it has already validated and gets a signed one back, and it
 * re-validates what comes back. Adapters for Freighter / Stellar Wallets Kit / passkeys are thin
 * wrappers around this.
 *
 * Forward compatibility (not implemented): contract-account / passkey wallets (SEP-45) will add an
 * OPTIONAL method (signing Soroban auth entries) alongside these; classic wallets keep working
 * unchanged because `Session.authMethod` and `classifyAccount()` already route by account type.
 */
export interface WalletAdapter {
  /** The account that will authenticate (a classic `G…` address today). */
  getPublicKey(opts?: { signal?: AbortSignal }): Promise<string>;
  /** Sign a SEP-10 challenge (base64 XDR) for `address` on `networkPassphrase`; resolve to the signed XDR. */
  signTransaction(xdr: string, opts: { networkPassphrase: string; address: string; signal?: AbortSignal }): Promise<string>;
}

/**
 * A CONTRACT-account (C…) wallet, e.g. a passkey smart wallet. It authenticates with SEP-45: the SDK validates the
 * anchor's challenge and hands the wallet ONE Soroban authorization entry (base64 XDR) to sign; the wallet returns that
 * entry, signed. As with `WalletAdapter` the SDK never sees a key, and re-validates what comes back.
 * `getPublicKey()` returns the wallet's contract address (C…). SEP-10 / classic wallets are unaffected.
 */
export interface ContractWalletAdapter {
  getPublicKey(opts?: { signal?: AbortSignal }): Promise<string>;
  /** Sign the authorization entry (base64 `SorobanAuthorizationEntry`) addressed to `address`; resolve to the signed entry (base64). */
  signAuthEntry(entryXdr: string, opts: { networkPassphrase: string; address: string; signal?: AbortSignal }): Promise<string>;
}

export const isContractWallet = (w: WalletAdapter | ContractWalletAdapter): w is ContractWalletAdapter =>
  typeof (w as ContractWalletAdapter).signAuthEntry === 'function';
