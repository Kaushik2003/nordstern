import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.integration.config.js';

export default mergeConfig(base, defineConfig({ test: { globalSetup: ['tests/integration/sim-setup.ts'] } }));
