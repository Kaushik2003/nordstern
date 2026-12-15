import { defineConfig } from 'vitest/config';

// REAL-network integration tests (tests/integration). Not part of `npm test`: they need a target
// (see tests/integration/_env.ts) and make real HTTP calls.
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.int.test.ts'],
    setupFiles: ['tests/integration/_guard.ts'],
    testTimeout: 120_000, hookTimeout: 60_000, fileParallelism: false, watch: false,
  },
});
