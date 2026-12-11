import { type Sim, startSim } from '../../tools/sim.js';

// globalSetup for `npm run test:integration:sim`: start the loopback dev simulator and point the suite at it.
let sim: Sim;
export async function setup() {
  sim = await startSim({ log: process.env.SIM_LOG === '1' });
  Object.assign(process.env, {
    NORDSTERN_AGGREGATOR_URL: sim.aggregatorUrl, NORDSTERN_HORIZON_URL: sim.horizonUrl, NORDSTERN_ANCHOR_ID: 'sim-alpha',
    NORDSTERN_SIM_CONTROL_URL: sim.controlUrl, NORDSTERN_ALLOW_INSECURE_HTTP: '1',
  });
  console.log(`\n[sim] DEV SIMULATOR on ${sim.origin} — this run does NOT verify B6 (real anchor)\n`);
}
export async function teardown() { await sim?.close(); }
