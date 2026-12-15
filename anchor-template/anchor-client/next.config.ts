import type { NextConfig } from 'next';

const bizUrl   = process.env.BIZ_URL            ?? 'http://localhost:3000';
const cpUrl    = process.env.CP_URL             ?? 'http://localhost:3002';
const netPass  = process.env.NETWORK_PASSPHRASE ?? 'Test SDF Network ; September 2015';
const isMainnet = netPass.includes('Public Global');

// TEST-ONLY wallet hook (lib/wallet.ts). Decided at BUILD time and always defined: '' compiles the hook out of the bundle entirely; it can be 'testnet' and
// nothing else, and a mainnet build refuses to proceed with it set. The Dockerfile declares no ARG for it, so a container image cannot enable it.
const e2eWallet = process.env.NEXT_PUBLIC_E2E_WALLET === 'testnet' ? 'testnet' : '';
if (process.env.NEXT_PUBLIC_E2E_WALLET && e2eWallet !== 'testnet') throw new Error('NEXT_PUBLIC_E2E_WALLET may only be "testnet" (or unset)');
if (e2eWallet && isMainnet) throw new Error('NEXT_PUBLIC_E2E_WALLET must never be set for a mainnet build');

const config: NextConfig = {
  output: 'standalone',

  // Expose network info to the browser bundle (baked in at build time).
  env: {
    NEXT_PUBLIC_NET_PASS:   netPass,
    NEXT_PUBLIC_IS_MAINNET: String(isMainnet),
    NEXT_PUBLIC_ASSET_CODE: process.env.NEXT_PUBLIC_ASSET_CODE || 'USDC',
    NEXT_PUBLIC_E2E_WALLET: e2eWallet,
  },

  async rewrites() {
    return [
      { source: '/cp/:path*',  destination: `${cpUrl}/:path*` },
    ];
  },
};

export default config;
