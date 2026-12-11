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
