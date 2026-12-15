import { defineConfig } from 'vitest/config';

// Pure-logic suites run instantly; *.integration suites spin a real Postgres via
// Testcontainers (same convention as business-server) and hit the real Express app + SQL.
// Files run sequentially (one container at a time); generous timeouts for container start.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    pool: 'forks',
    watch: false,
  },
});
