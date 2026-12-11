/** Public (browser) configuration. Testnet only: this example never sets `allowMainnet`. */
export const config = {
  aggregatorUrl: process.env.NEXT_PUBLIC_NORDSTERN_AGGREGATOR_URL ?? '',
  horizonUrl: process.env.NEXT_PUBLIC_NORDSTERN_HORIZON_URL || undefined,
  allowInsecureHttp: process.env.NEXT_PUBLIC_ALLOW_INSECURE_HTTP === '1',
  devWallet: process.env.NEXT_PUBLIC_ENABLE_DEV_WALLET === '1',
};
