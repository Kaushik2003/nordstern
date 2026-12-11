import { defineConfig } from 'tsup';

// ESM + CJS + .d.ts, sourcemaps. Stellar SDK stays an external (peer-style) dependency so
// consumers dedupe it and we never bundle a second copy of the crypto code.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  treeshake: true,
  external: ['@stellar/stellar-sdk'],
});
