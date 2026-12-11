import { z } from 'zod';
import { type ClientContext, assertNetwork, parseWire } from './context.js';
import { InvalidParameterError, InvalidResponseError } from './errors.js';
import type { IssuedAsset } from './assets.js';
import type { NetworkName } from './config.js';

// ─── Wire schemas (the aggregator's GET /v1/anchors contract) ───────────────────
const decimalOrNull = z.string().regex(/^\d{1,18}(\.\d{1,7})?$/).nullable();
export const limitsSchema = z.object({
  min: decimalOrNull,
  max: decimalOrNull,
  source: z.enum(['anchor', 'registry', 'unknown']),
}).strict();

const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/;
const wireAnchor = z.object({
  id: z.string().regex(/^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/),
  name: z.string().min(1).max(100),
  homeDomain: z.string().max(100).regex(HOST),
  network: z.enum(['testnet', 'mainnet']),
  status: z.string(),
  available: z.boolean(),
  regions: z.array(z.string().max(50)).max(100),
  assets: z.array(z.object({ code: z.string().regex(/^[A-Za-z0-9]{1,12}$/), issuer: z.string().regex(/^G[A-Z2-7]{55}$/).optional() })).max(100),
  rails: z.array(z.string().max(50)).max(100),
  settlementModel: z.string().max(50).nullable(),
  limits: limitsSchema,
  stellarTomlUrl: z.string().max(300),
}).passthrough().superRefine((a, ctx) => {
  // Anchor identity binding: the toml URL must be exactly <homeDomain>/.well-known/stellar.toml.
  // Without this a compromised registry row could point us at someone else's stellar.toml.
  try {
    const u = new URL(a.stellarTomlUrl);
    const ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.host === a.homeDomain && u.pathname === '/.well-known/stellar.toml'
      && !u.username && !u.password && !u.search && !u.hash;
    if (!ok) ctx.addIssue({ code: 'custom', path: ['stellarTomlUrl'], message: 'must be the anchor\'s own /.well-known/stellar.toml' });
  } catch { ctx.addIssue({ code: 'custom', path: ['stellarTomlUrl'], message: 'invalid URL' }); }
});

const listSchema = z.object({ network: z.enum(['testnet', 'mainnet']), anchors: z.array(wireAnchor).max(1000) }).passthrough();

// ─── Public types ──────────────────────────────────────────────────────────────
/**
 * Asset bounds in ASSET units. `source:'unknown'` means NOTHING is declared — it is NOT
 * "unlimited"; the amount was not range-checked.
 */
export interface Limits { min: string | null; max: string | null; source: 'anchor' | 'registry' | 'unknown' }
/** `issuer` is absent when the registry could not attribute one (never guess it). */
export interface AnchorAsset { code: string; issuer?: string }

export interface Anchor {
  id: string;
  name: string;
  /** Host[:port] the anchor's SEP endpoints are served from; the identity everything is bound to. */
  homeDomain: string;
  network: NetworkName;
  available: boolean;
  regions: string[];
  assets: AnchorAsset[];
  rails: string[];
  settlementModel: string | null;
  /** Registration-time bounds; a quote carries the anchor's live limits. */
  limits: Limits;
  stellarTomlUrl: string;
}

const toAnchor = (w: z.output<typeof wireAnchor>): Anchor => ({
  id: w.id, name: w.name, homeDomain: w.homeDomain, network: w.network, available: w.available, regions: w.regions,
  assets: w.assets.map((a) => ({ code: a.code, ...(a.issuer ? { issuer: a.issuer } : {}) })),
  rails: w.rails, settlementModel: w.settlementModel, limits: w.limits, stellarTomlUrl: w.stellarTomlUrl,
});

export interface ListAnchorsOptions {
  /** Full identity (code + issuer). Anchors whose issuer is unknown/different are excluded. */
  asset?: IssuedAsset;
  rail?: string;
  region?: string;
  signal?: AbortSignal;
}

const ID = /^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/;

export class AnchorsResource {
  constructor(private readonly ctx: ClientContext) {}

  /** Nordstern-provisioned anchors on this client's network. */
  async list(opts: ListAnchorsOptions = {}): Promise<Anchor[]> {
    const path = '/v1/anchors';
    const body = await this.ctx.http.get<unknown>(path, { query: { asset: opts.asset?.code, rail: opts.rail, region: opts.region }, signal: opts.signal });
    const res = parseWire(listSchema, body, { method: 'GET', path });
    assertNetwork(this.ctx.config.network, res.network, 'The aggregator', { method: 'GET', path });
    for (const a of res.anchors) assertNetwork(this.ctx.config.network, a.network, `Anchor "${a.id}"`, { method: 'GET', path });
    let anchors = res.anchors.map(toAnchor);
    // The server filters by code only; enforce full asset identity (issuer) here.
    const want = opts.asset;
    if (want) anchors = anchors.filter((a) => a.assets.some((x) => x.code === want.code && x.issuer === want.issuer));
    return anchors;
  }

  async get(id: string, opts: { signal?: AbortSignal } = {}): Promise<Anchor> {
    if (typeof id !== 'string' || !ID.test(id)) throw new InvalidParameterError('Invalid anchor id');
    const path = `/v1/anchors/${id}`;
    const body = await this.ctx.http.get<unknown>(path, { signal: opts.signal });
    const a = parseWire(wireAnchor, body, { method: 'GET', path });
    assertNetwork(this.ctx.config.network, a.network, `Anchor "${a.id}"`, { method: 'GET', path });
    if (a.id !== id) throw new InvalidResponseError('Server answered for a different anchor', { context: { method: 'GET', path } });
    return toAnchor(a);
  }
}
