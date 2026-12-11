import path from 'node:path';
import type { NextConfig } from 'next';

// The SDK is consumed as a normal package (file: dependency on ../..), built to ESM/CJS in its dist/.
const config: NextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot: path.join(__dirname),          // this example has its own lockfile; don't infer the parent package as the root
  webpack(cfg) {
    // stellar-base probes for the OPTIONAL native `sodium-native` (falls back to tweetnacl, which is what browsers use).
    // The probe's dynamic require makes webpack emit a harmless warning; silence exactly that, nothing else.
    cfg.ignoreWarnings = [...(cfg.ignoreWarnings ?? []), { module: /node_modules\/(require-addon|sodium-native)\// }];
    return cfg;
  },
};
export default config;
