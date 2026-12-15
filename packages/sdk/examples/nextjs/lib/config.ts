/** Public (browser) configuration. Testnet only: this example never sets `allowMainnet`. */
export const config = {
  aggregatorUrl: process.env.NEXT_PUBLIC_NORDSTERN_AGGREGATOR_URL ?? '',
  horizonUrl: process.env.NEXT_PUBLIC_NORDSTERN_HORIZON_URL || undefined,
  allowInsecureHttp: process.env.NEXT_PUBLIC_ALLOW_INSECURE_HTTP === '1',
  // Passkey smart wallets (testnet only). The relayer URL is the authenticating GATEWAY (infrastructure/relayer), never the raw proxy.
  passkey: {
    rpcUrl: process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org',
    wasmHash: process.env.NEXT_PUBLIC_SMART_ACCOUNT_WASM || 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
    webauthnVerifier: process.env.NEXT_PUBLIC_WEBAUTHN_VERIFIER || '',
    ed25519Verifier: process.env.NEXT_PUBLIC_ED25519_VERIFIER || '',
    relayerUrl: process.env.NEXT_PUBLIC_RELAYER_URL || '',
  },
  devWallet: process.env.NEXT_PUBLIC_ENABLE_DEV_WALLET === '1',
};
