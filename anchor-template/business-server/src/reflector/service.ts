import type { RateQuote } from '../adapters/rate/RateProvider.js';
import { type GuardPolicy, type GuardVerdict, evaluateGuard } from './guard.js';
import type { ReferenceResult } from './reader.js';

// ─── PriceGuard: reader + policy → assessment (never throws) ──────────────────────

/** JSON-safe, clearly-labelled view of the reference. It is DATA ABOUT THE MARKET, not a price the anchor will use. */
export interface ReferenceView {
  source: 'reflector';
  role: 'reference_only';
  /** The network the oracle data was read from (always mainnet today). */
  referenceNetwork: 'mainnet' | 'testnet';
  /** The network THIS anchor transacts on. Differs for a testnet anchor using mainnet reference data. */
  anchorNetwork: 'mainnet' | 'testnet';
  inrPerUsdc: string;
  usdcUsd: string;
  inrUsd: string;
  asOf: string;
  ageSeconds: number;
  note: string;
}

export interface GuardAssessment { verdict: GuardVerdict; reference: ReferenceView | null }

export interface PriceGuardOptions {
  /** A function lets operators change thresholds at runtime (read on every assessment). */
  policy: GuardPolicy | (() => GuardPolicy);
  /** null when the guard is off or the reader could not be built. */
  reader: { inrPerUsdc(): Promise<ReferenceResult> } | null;
  applicable: () => boolean;
  anchorNetwork: 'mainnet' | 'testnet';
  now?: () => number;
  onVerdict?: (v: GuardVerdict, primary: RateQuote) => void;
}

export class PriceGuard {
  constructor(private readonly o: PriceGuardOptions) {}

  get policy(): GuardPolicy { return typeof this.o.policy === 'function' ? this.o.policy() : this.o.policy; }

  /**
   * Assess a rate the anchor is about to USE for a NEW order. Never throws and never alters the rate: the
   * worst outcome of any failure in here is a `degraded` verdict, which callers must treat as "proceed".
   */
  async assess(primary: RateQuote): Promise<GuardAssessment> {
    const now = (this.o.now ?? Date.now)();
    try {
      const policy = this.policy;
      const applicable = this.o.applicable();
      const reference = policy.mode !== 'off' && applicable && this.o.reader ? await this.o.reader.inrPerUsdc() : null;
      const verdict = evaluateGuard({ applicable, primary: { inrPerUsdc: primary.inrPerUsdc, unverified: primary.stale === true }, reference, now }, policy);
      try { this.o.onVerdict?.(verdict, primary); } catch { /* logging must never affect pricing */ }
      return { verdict, reference: reference?.ok ? this.view(reference.price, now) : null };
    } catch (e) {
      const verdict: GuardVerdict = {
        status: 'degraded', mode: this.policy.mode, blocked: false, deviationBps: null, depegBps: null, referenceAgeSec: null,
        checkedAt: new Date(now).toISOString(), reasons: [{ code: 'reference_unavailable', message: `price guard error: ${String((e as Error)?.message ?? e).slice(0, 100)}` }],
      };
      return { verdict, reference: null };
    }
  }

  /** Read-only look at the reference for monitoring (does not need a primary rate). Never throws. */
  async referenceSnapshot(): Promise<{ applicable: boolean; reference: ReferenceView | null; unavailableReason: string | null }> {
    const now = (this.o.now ?? Date.now)();
    try {
      const applicable = this.o.applicable();
      if (!applicable) return { applicable, reference: null, unavailableReason: 'not_applicable' };
      if (!this.o.reader) return { applicable, reference: null, unavailableReason: 'reader_disabled' };
      const r = await this.o.reader.inrPerUsdc();
      return r.ok ? { applicable, reference: this.view(r.price, now), unavailableReason: null } : { applicable, reference: null, unavailableReason: r.reason };
    } catch { return { applicable: false, reference: null, unavailableReason: 'error' }; }
  }

  private view(p: import('./reader.js').ReferencePrice, now: number): ReferenceView {
    const crossNetwork = p.network !== this.o.anchorNetwork;
    return {
      source: 'reflector', role: 'reference_only', referenceNetwork: p.network, anchorNetwork: this.o.anchorNetwork,
      inrPerUsdc: p.inrPerUsdc, usdcUsd: p.usdcUsd, inrUsd: p.inrUsd, asOf: p.asOf,
      ageSeconds: Math.max(0, Math.floor((now - Date.parse(p.asOf)) / 1000)),
      note: crossNetwork
        ? `Read-only ${p.network} reference data (this anchor runs on ${this.o.anchorNetwork}). Not an executable price.`
        : 'Read-only reference data. Not an executable price.',
    };
  }
}
