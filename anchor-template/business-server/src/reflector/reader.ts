import BigNumber from 'bignumber.js';
import { Account, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';

// ─── Reflector reader (READ-ONLY REFERENCE DATA — never an executable price) ───────
// Reads INR/USD (fiat oracle) and USDC/USD (CEX/DEX oracle) from Reflector's SEP-40 contracts via
// Soroban RPC *simulation*: free, no key, nothing is submitted. The result is used ONLY by the price
// guard to sanity-check the anchor's own rate. Nothing in this file may feed a transaction amount.
//
// Verified on-chain (2026-12-11): both oracles use USD as base, 14 decimals, a 300s tick; `prices(asset, 1)`
// returns [latest, previous]. INR exists only on the MAINNET fiat oracle, so a testnet anchor may use these
// mainnet reads as a clearly-labelled reference. `twap`/`x_*` are not exposed, so the cross-rate is computed here.
//
// Contract with callers: `inrPerUsdc()` NEVER throws and never blocks longer than its timeout. A failure is a
// value (`{ ok:false, reason }`), because the oracle being down must not be able to break a money flow.

BigNumber.config({ DECIMAL_PLACES: 18, ROUNDING_MODE: BigNumber.ROUND_HALF_UP });

export const REFLECTOR_MAINNET = {
  fx: 'CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC',      // Fiat exchange rates (USD base)
  cexdex: 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN',  // External CEXs & DEXs (USD base)
} as const;

const DECIMALS = 14;
const MAX_RESOLUTION_SEC = 900;     // a feed ticking slower than 15 min is not what we validated against
const META_TTL_MS = 3_600_000;

export type ReferenceFailure = 'rpc_error' | 'timeout' | 'breaker_open' | 'contract_mismatch' | 'no_price' | 'bad_data' | 'skewed';
export type ReferenceResult = { ok: true; price: ReferencePrice } | { ok: false; reason: ReferenceFailure; detail?: string };

export interface ReferencePrice {
  source: 'reflector';
  network: 'mainnet' | 'testnet';
  /** INR per 1 USDC = (USDC/USD) / (INR/USD). Decimal string, 6 dp. */
  inrPerUsdc: string;
  inrUsd: string;
  usdcUsd: string;
  /** Previous 5-minute tick of each leg (for jump detection), when available. */
  previous?: { inrUsd: string; usdcUsd: string };
  /** ISO time of the OLDER of the two legs. */
  asOf: string;
  ageSeconds: number;
  contracts: { fx: string; cexdex: string };
}

export type Simulate = (contractId: string, method: string, args?: xdr.ScVal[]) => Promise<unknown>;

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => new Promise<T>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('timeout')), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

/** Soroban-RPC backed `Simulate`. Read-only: an unfunded throwaway source account is fine for simulation. */
export function sorobanSimulate(rpcUrl: string, timeoutMs = 5000): Simulate {
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(rpcUrl);
  if (!/^https:\/\//.test(rpcUrl) && !local) throw new Error('REFLECTOR_RPC_URL must be https');
  const server = new rpc.Server(rpcUrl, { allowHttp: local });
  const source = new Account(Keypair.random().publicKey(), '0');
  return async (contractId, method, args = []) => {
    const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase: Networks.PUBLIC, timebounds: { minTime: 0, maxTime: 0 } })
      .addOperation(new Contract(contractId).call(method, ...args)).build();
    const sim = await withTimeout(server.simulateTransaction(tx), timeoutMs);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error.slice(0, 120)}`);
    if (!sim.result) throw new Error('simulation returned no result');
    return scValToNative(sim.result.retval);
  };
}

const asset = (symbol: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(symbol)]);

interface Tick { price: BigNumber; timestamp: number }
const toTick = (x: unknown): Tick | undefined => {
  const r = x as { price?: unknown; timestamp?: unknown } | null;
  if (!r || (typeof r.price !== 'bigint' && typeof r.price !== 'number') || (typeof r.timestamp !== 'bigint' && typeof r.timestamp !== 'number')) return undefined;
  return { price: new BigNumber(r.price.toString()).shiftedBy(-DECIMALS), timestamp: Number(r.timestamp) };
};

export interface ReaderOptions {
  simulate: Simulate;
  fx?: string;
  cexdex?: string;
  network?: 'mainnet' | 'testnet';
  now?: () => number;
  cacheMs?: number;
  /** Hard cap on how long a CALLER waits (default 3000ms). The fetch itself continues in the background and warms the cache. */
  deadlineMs?: number;
  breakerThreshold?: number;
  breakerOpenMs?: number;
}

export class ReflectorReader {
  readonly #o: Required<Omit<ReaderOptions, 'simulate'>> & { simulate: Simulate };
  #cache?: { at: number; value: ReferenceResult };
  #inflight?: Promise<ReferenceResult>;
  #failures = 0;
  #openUntil = 0;
  #metaOkUntil = 0;

  constructor(o: ReaderOptions) {
    this.#o = {
      simulate: o.simulate, fx: o.fx ?? REFLECTOR_MAINNET.fx, cexdex: o.cexdex ?? REFLECTOR_MAINNET.cexdex, network: o.network ?? 'mainnet',
      now: o.now ?? Date.now, cacheMs: o.cacheMs ?? 30_000, deadlineMs: o.deadlineMs ?? 3000, breakerThreshold: o.breakerThreshold ?? 3, breakerOpenMs: o.breakerOpenMs ?? 60_000,
    };
  }

  /** INR per USDC as a read-only reference. Never throws. */
  inrPerUsdc(): Promise<ReferenceResult> {
    const now = this.#o.now();
    if (this.#openUntil > now) return Promise.resolve({ ok: false, reason: 'breaker_open' });
    if (this.#cache && now - this.#cache.at < this.#o.cacheMs) return Promise.resolve(this.#cache.value);
    this.#inflight ??= this.#fetch().then((r) => {
      if (r.ok) { this.#failures = 0; this.#cache = { at: this.#o.now(), value: r }; }
      else if (r.reason === 'rpc_error' || r.reason === 'timeout') {
        if (++this.#failures >= this.#o.breakerThreshold) { this.#openUntil = this.#o.now() + this.#o.breakerOpenMs; this.#failures = 0; }
      }
      return r;
    }).catch((e): ReferenceResult => ({ ok: false, reason: 'rpc_error', detail: String((e as Error)?.message ?? e).slice(0, 120) }))
      .finally(() => { this.#inflight = undefined; });
    // A caller never waits longer than `deadlineMs`: a slow oracle must not slow a NEW order down (it is fail-open
    // anyway). The in-flight fetch keeps going, and populates the cache for the next caller.
    const inflight = this.#inflight;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<ReferenceResult>((resolve) => { timer = setTimeout(() => resolve({ ok: false, reason: 'timeout', detail: 'deadline' }), this.#o.deadlineMs); });
    return Promise.race([inflight, deadline]).finally(() => clearTimeout(timer));
  }

  async #meta(contract: string): Promise<ReferenceFailure | undefined> {
    const { simulate } = this.#o;
    const [decimals, base, resolution] = await Promise.all([simulate(contract, 'decimals'), simulate(contract, 'base'), simulate(contract, 'resolution')]);
    const okBase = Array.isArray(base) && base[0] === 'Other' && base[1] === 'USD';
    if (Number(decimals) !== DECIMALS || !okBase || !(Number(resolution) > 0 && Number(resolution) <= MAX_RESOLUTION_SEC)) return 'contract_mismatch';
    return undefined;
  }

  async #fetch(): Promise<ReferenceResult> {
    const { simulate, fx, cexdex, now } = this.#o;
    try {
      // Refuse to read from a contract that isn't what we validated (wrong address, upgrade, different base/decimals).
      if (this.#metaOkUntil <= now()) {
        const bad = (await Promise.all([this.#meta(fx), this.#meta(cexdex)])).find(Boolean);
        if (bad) return { ok: false, reason: bad, detail: 'oracle metadata (decimals/base/resolution) is not what was validated' };
        this.#metaOkUntil = now() + META_TTL_MS;
      }
      // prices(asset, 1) => [latest, previous] (newest first).
      const [inrRaw, usdcRaw] = await Promise.all([
        simulate(fx, 'prices', [asset('INR'), nativeToScVal(1, { type: 'u32' })]),
        simulate(cexdex, 'prices', [asset('USDC'), nativeToScVal(1, { type: 'u32' })]),
      ]);
      const inr = Array.isArray(inrRaw) ? inrRaw.map(toTick) : [];
      const usdc = Array.isArray(usdcRaw) ? usdcRaw.map(toTick) : [];
      if (!inr[0] || !usdc[0]) return { ok: false, reason: 'no_price' };

      const nowSec = Math.floor(now() / 1000);
      for (const t of [inr[0], usdc[0]]) {
        if (!t.price.isFinite() || t.price.lte(0) || t.timestamp > nowSec + 60) return { ok: false, reason: 'bad_data', detail: 'non-positive price or future timestamp' };
      }
      // Plausibility band: catches a mis-scaled decode, not market moves (1 USD = 1..1000 INR; USDC ~ $1).
      if (inr[0].price.lt('0.001') || inr[0].price.gt(1) || usdc[0].price.lt('0.5') || usdc[0].price.gt(2)) return { ok: false, reason: 'bad_data', detail: 'price outside plausibility band' };
      // Both legs come from different contracts: they must describe (almost) the same moment.
      if (Math.abs(inr[0].timestamp - usdc[0].timestamp) > 2 * 300) return { ok: false, reason: 'skewed' };

      const older = Math.min(inr[0].timestamp, usdc[0].timestamp);
      const prev = inr[1] && usdc[1] ? { inrUsd: inr[1].price.toFixed(14), usdcUsd: usdc[1].price.toFixed(14) } : undefined;
      return {
        ok: true,
        price: {
          source: 'reflector', network: this.#o.network,
          inrPerUsdc: usdc[0].price.dividedBy(inr[0].price).toFixed(6),
          inrUsd: inr[0].price.toFixed(14), usdcUsd: usdc[0].price.toFixed(14),
          ...(prev ? { previous: prev } : {}),
          asOf: new Date(older * 1000).toISOString(), ageSeconds: Math.max(0, nowSec - older),
          contracts: { fx, cexdex },
        },
      };
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      return { ok: false, reason: msg === 'timeout' ? 'timeout' : 'rpc_error', detail: msg.slice(0, 120) };
    }
  }
}
