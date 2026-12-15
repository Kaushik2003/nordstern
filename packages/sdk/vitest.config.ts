import { defineConfig } from 'vitest/config';

// Unit tests only (no network, no containers). Real-testnet integration tests arrive with S7 and
// live in tests/integration, excluded here so `npm test` is always hermetic.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], exclude: ['tests/integration/**', 'node_modules/**'], watch: false },
});
