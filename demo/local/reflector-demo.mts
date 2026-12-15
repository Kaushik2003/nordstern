// Reflector price safeguards, live. Reads Reflector's real oracle contracts (READ-ONLY simulation over a public Soroban RPC: nothing is
// signed or submitted, no key, no fee), then runs NordStern's real guard policy against a range of hypothetical anchor rates.
// usage (from anchor-template/business-server):  npx tsx ../../demo/local/reflector-demo.mts
import { ReflectorReader, sorobanSimulate } from '../../anchor-template/business-server/src/reflector/reader.ts';
import { evaluateGuard, DEFAULT_POLICY, type GuardPolicy } from '../../anchor-template/business-server/src/reflector/guard.ts';

const rpc = process.env.REFLECTOR_RPC_URL ?? 'https://soroban-rpc.mainnet.stellar.gateway.fm';
const reader = new ReflectorReader({ simulate: sorobanSimulate(rpc, 15_000), deadlineMs: 30_000 });
const ref = await reader.inrPerUsdc();
if (!ref.ok) { console.error('Reflector reference unavailable:', ref.reason, ref.detail ?? ''); process.exit(1); }
const p = ref.price;
console.log('REFLECTOR (live, read-only)');
console.log(`  INR/USD ${p.inrUsd}   USDC/USD ${p.usdcUsd}   => reference INR per USDC ${p.inrPerUsdc}   (age ${p.ageSeconds}s, as of ${p.asOf})`);
console.log('  It is a reference only: it never sets, replaces or falls back to a price.\n');

const base = Number(p.inrPerUsdc);
const scenario = (label: string, mult: number, policy: GuardPolicy, reference = ref as typeof ref) => {
  const rate = (base * mult).toFixed(2);
  const v = evaluateGuard({ applicable: true, primary: { inrPerUsdc: rate }, reference, now: Date.now() }, policy);
  const reasons = v.reasons.map((r) => r.code).join(',') || '-';
  console.log(`  ${label.padEnd(38)} anchor rate ${rate.padStart(7)}  deviation ${String(v.deviationBps ?? '-').padStart(6)} bps  => ${v.status.toUpperCase().padEnd(8)} blocked=${v.blocked}  ${reasons}`);
};
const advisory: GuardPolicy = { ...DEFAULT_POLICY, mode: 'advisory' };
const enforce: GuardPolicy = { ...DEFAULT_POLICY, mode: 'enforce' };
console.log(`GUARD, advisory mode (default): warn at ${DEFAULT_POLICY.warnBps} bps, block level ${DEFAULT_POLICY.blockBps} bps, but advisory NEVER blocks`);
scenario('anchor rate equals the market', 1.0, advisory);
scenario('anchor 0.5% off', 1.005, advisory);
scenario('anchor 2% off', 1.02, advisory);
scenario('anchor 10% off (fat finger)', 1.1, advisory);
console.log('\nGUARD, enforce mode: can refuse to START a new order on positive evidence only (never touches an existing order)');
scenario('anchor 0.5% off', 1.005, enforce);
scenario('anchor 2% off', 1.02, enforce);
scenario('anchor 10% off (fat finger)', 1.1, enforce);
console.log('\nSAFE FAILURE: a missing or stale reference can never block or warn on price (an outage never reprices or blocks a customer)');
const stale = { ok: true as const, price: { ...p, asOf: new Date(Date.now() - 5000_000).toISOString(), ageSeconds: 5000 } };   // the guard ages the reference from its OWN timestamp
const down = { ok: false as const, reason: 'rpc_error' as const };
scenario('reference STALE (5000s old), 10% off', 1.1, enforce, stale as never);
scenario('reference UNAVAILABLE, 10% off', 1.1, enforce, down as never);

console.log('\nFAULT INJECTION (clearly synthetic: the live reference below is edited to simulate a market event; the guard policy is the real one)');
const depegged = { ok: true as const, price: { ...p, usdcUsd: (Number(p.usdcUsd) * 0.985).toFixed(14), inrPerUsdc: (Number(p.inrPerUsdc) / 0.985).toFixed(6) } };
const depegEvidence = evaluateGuard({ applicable: true, primary: { inrPerUsdc: depegged.price.inrPerUsdc }, reference: depegged, now: Date.now() }, enforce);
console.log(`  USDC DEPEGS 1.5% (injected): depeg ${depegEvidence.depegBps} bps => ${depegEvidence.status.toUpperCase()} blocked=${depegEvidence.blocked} ${depegEvidence.reasons.map((r) => r.code).join(',')}`);
const jumped = { ok: true as const, price: { ...p, previous: { inrUsd: (Number(p.inrUsd) * 1.05).toFixed(14), usdcUsd: p.usdcUsd } } };
const jv = evaluateGuard({ applicable: true, primary: { inrPerUsdc: p.inrPerUsdc }, reference: jumped, now: Date.now() }, enforce);
console.log(`  INR/USD JUMPS 5% in one tick (injected): => ${jv.status.toUpperCase()} blocked=${jv.blocked} ${jv.reasons.map((r) => r.code).join(',')}   (a jump is a signal, warn-only)`);
console.log('\nEXISTING TRANSACTIONS ARE UNAFFECTED: the guard only runs when a NEW order or rate lock is created. A withdrawal that is already locked keeps its terms even if the feed is down and the oracle contradicts it:');
console.log('  proven by business-server test "after locking, reloads show the SAME terms even with the feed down and the oracle contradicting it" (check.sh runs it).');
