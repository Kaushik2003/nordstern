import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { NextFunction, Request, Response as ExpressResponse } from 'express';
import { StrKey } from '@stellar/stellar-sdk';
import { Agent, fetch as undiciFetch } from 'undici';
import {
  AGGREGATOR_SERVICE_SECRET, ALLOW_PRIVATE_ANCHOR_HOSTS, DEV_SECRET_DEFAULT, NETWORK,
} from './config.js';

// ─── Service-secret auth (registry writes) ──────────────────────────────────────
// Registry writes are internal (platform-api → aggregator). Fails CLOSED when no secret is
// configured. Compared via SHA-256 digests + timingSafeEqual so neither length nor content
// leaks through timing.
const digest = (s: string) => crypto.createHash('sha256').update(s).digest();

export function requireServiceSecret(req: Request, res: ExpressResponse, next: NextFunction): void {
  if (!AGGREGATOR_SERVICE_SECRET) {
    res.status(503).json({ error: 'Registry writes are disabled: AGGREGATOR_SERVICE_SECRET is not configured' });
    return;
  }
  const bearer = req.header('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const given = req.header('x-service-secret') ?? bearer ?? '';
  if (!crypto.timingSafeEqual(digest(given), digest(AGGREGATOR_SERVICE_SECRET))) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

/** Refuse to boot a mainnet aggregator with a missing / default / weak registration secret. */
export function assertBootConfig(): void {
  if (NETWORK === 'mainnet' && (AGGREGATOR_SERVICE_SECRET.length < 32 || AGGREGATOR_SERVICE_SECRET === DEV_SECRET_DEFAULT)) {
    throw new Error('mainnet requires AGGREGATOR_SERVICE_SECRET (>= 32 chars, not the dev default)');
  }
  if (!AGGREGATOR_SERVICE_SECRET) {
    console.warn('[aggregator] AGGREGATOR_SERVICE_SECRET unset — anchor registration is disabled (fails closed)');
  }
}

// ─── Private / reserved address detection ───────────────────────────────────────
function v4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
}
const V4_BLOCKS: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
];
export function isPrivateIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) {
    const n = v4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => (n >>> (32 - bits)) === (v4ToInt(base) >>> (32 - bits)));
  }
  if (kind === 6) {
    const l = ip.toLowerCase();
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return l === '::' || l === '::1' || /^f[cd]/.test(l) || /^fe[89ab]/.test(l) || l.startsWith('ff');
  }
  return true; // not an IP at all → treat as unsafe
}

// ─── Registration validation ────────────────────────────────────────────────────
export class ValidationError extends Error {}

const ID_RE = /^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/; // matches provisioner slugs; anchors.id is VARCHAR(50)
const LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const ASSET_CODE_RE = /^[A-Za-z0-9]{1,12}$/;

export function validateAnchorId(id: unknown): string {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new ValidationError('id must be 1-50 chars of a-z, 0-9 or "-" (not at the ends)');
  return id;
}

/** Public SEP host (bare hostname, optional port). No scheme, path, userinfo, or IP literal. */
export function validateDomain(raw: unknown): string {
  if (typeof raw !== 'string') throw new ValidationError('domain is required');
  const d = raw.trim().toLowerCase();
  const m = d.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/);
  if (!m || d.length > 100) throw new ValidationError('domain must be a bare hostname (no scheme, path or credentials)');
  const host = m[1];
  if (net.isIP(host)) {
    if (!ALLOW_PRIVATE_ANCHOR_HOSTS) throw new ValidationError('IP-literal domains are not allowed');
    return d;
  }
  const labels = host.split('.');
  if (labels.length < 2 && !ALLOW_PRIVATE_ANCHOR_HOSTS) throw new ValidationError('domain must be fully qualified');
  if (!labels.every((l) => LABEL_RE.test(l))) throw new ValidationError('domain contains an invalid label');
  if (!ALLOW_PRIVATE_ANCHOR_HOSTS && /(^|\.)(localhost|local|internal|localdomain)$/.test(host)) {
    throw new ValidationError('local domains are not allowed');
  }
  return d;
}

/** The Docker-DNS name the provisioner gives each anchor's business-server. */
export const internalApiHost = (id: string) => `business-server-${id}`;
const isInternalApi = (u: URL, id: string) =>
  u.protocol === 'http:' && u.hostname === internalApiHost(id) && (u.port === '3000' || u.port === '');

/**
 * api_url is fetched by the aggregator (health + live rate). It must be EITHER the exact
 * internal business-server name for this anchor, OR a public hostname (resolved + checked
 * at fetch time). Credentials, odd schemes and arbitrary internal names are rejected.
 */
export function validateApiUrl(raw: unknown, id: string): string {
  if (typeof raw !== 'string') throw new ValidationError('api_url must be a string');
  let u: URL;
  try { u = new URL(raw); } catch { throw new ValidationError('api_url is not a valid URL'); }
  if (u.username || u.password) throw new ValidationError('api_url must not contain credentials');
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ValidationError('api_url must be http(s)');
  if (isInternalApi(u, id)) return u.origin;
  if (ALLOW_PRIVATE_ANCHOR_HOSTS) return u.origin;
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, ''))) throw new ValidationError('api_url must not be an IP literal');
  if (u.protocol !== 'https:') throw new ValidationError('api_url must be https (or this anchor\'s internal business-server)');
  validateDomain(u.host);
  return u.origin;
}

export function validateNetwork(raw: unknown): typeof NETWORK {
  if (raw === undefined || raw === null || raw === '') return NETWORK; // legacy callers
  const v = String(raw).toLowerCase() === 'public' ? 'mainnet' : String(raw).toLowerCase();
  if (v !== 'testnet' && v !== 'mainnet') throw new ValidationError('network must be "testnet" or "mainnet"');
  if (v !== NETWORK) throw new ValidationError(`network mismatch: this aggregator serves ${NETWORK}, anchor declared ${v}`);
  return v;
}

export function validateCapabilities(caps: unknown): Record<string, unknown> {
  if (caps === undefined || caps === null) return {};
  if (typeof caps !== 'object' || Array.isArray(caps)) throw new ValidationError('capabilities must be an object');
  const c = caps as Record<string, unknown>;
  for (const key of ['supportedAssets', 'supportedRails', 'supportedBanks'] as const) {
    const v = c[key];
    if (v !== undefined && (!Array.isArray(v) || v.length > 50 || !v.every((x) => typeof x === 'string' && x.length <= 50))) {
      throw new ValidationError(`capabilities.${key} must be an array of short strings`);
    }
  }
  for (const a of (c.supportedAssets as string[] | undefined) ?? []) {
    if (!ASSET_CODE_RE.test(a)) throw new ValidationError(`invalid asset code "${a}"`);
  }
  if (c.assetIssuer !== undefined && !(typeof c.assetIssuer === 'string' && StrKey.isValidEd25519PublicKey(c.assetIssuer))) {
    throw new ValidationError('capabilities.assetIssuer must be a valid Stellar public key');
  }
  return c;
}

// ─── Safe outbound fetch ────────────────────────────────────────────────────────
export type Resolver = (host: string) => Promise<Array<{ address: string; family: number }>>;
const defaultResolver: Resolver = (host) => dns.lookup(host, { all: true, verbatim: true });

/** Resolve a hostname and require EVERY address to be public (one private A/AAAA record taints it). */
export async function resolvePublic(host: string, resolver: Resolver = defaultResolver) {
  const bare = host.replace(/^\[|\]$/g, '');
  const kind = net.isIP(bare);
  const addrs = kind ? [{ address: bare, family: kind }] : await resolver(bare);
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) throw new Error('refusing fetch to non-public address');
  return addrs;
}

/**
 * An undici Agent whose DNS lookup is PINNED to already-validated addresses. The connection
 * therefore goes to exactly the IPs we checked — DNS cannot change between "check" and
 * "connect" (rebinding). The request URL keeps the original hostname, so TLS SNI and
 * certificate hostname verification still run against it.
 */
export function pinnedLookup(addrs: Array<{ address: string; family: number }>) {
  let i = 0;
  return (_host: string, opts: { all?: boolean }, cb: (...a: any[]) => void) => {
    if (opts?.all) return cb(null, addrs);
    const pick = addrs[i++ % addrs.length];
    cb(null, pick.address, pick.family);
  };
}

export function pinnedAgent(addrs: Array<{ address: string; family: number }>, tls: Record<string, unknown> = {}): Agent {
  return new Agent({ keepAliveTimeout: 1_000, connect: { ...tls, lookup: pinnedLookup(addrs) } });
}

/**
 * Fetch an anchor-controlled URL. Redirects are refused (a 3xx to an internal address is the
 * classic SSRF bypass). Unless it is this anchor's internal business-server (or dev mode),
 * the hostname must be https, resolve ONLY to public addresses, and the connection is pinned
 * to those validated addresses (no DNS rebinding window).
 * `resolver`/`tls` are injection points for tests.
 */
export async function safeFetch(
  url: string, init: RequestInit = {},
  opts: { anchorId?: string; timeoutMs?: number; resolver?: Resolver; tls?: Record<string, unknown> } = {},
): Promise<Response> {
  const u = new URL(url);
  const internal = opts.anchorId !== undefined && isInternalApi(u, opts.anchorId);
  const base = { ...init, redirect: 'error' as const, signal: AbortSignal.timeout(opts.timeoutMs ?? 5000) };
  if (internal || ALLOW_PRIVATE_ANCHOR_HOSTS) return fetch(url, base);
  if (u.protocol !== 'https:') throw new Error('refusing non-https anchor fetch');
  const addrs = await resolvePublic(u.hostname, opts.resolver);
  // undici's own fetch: its Agent must be paired with the same undici version (Node's built-in
  // fetch bundles a different one).
  return undiciFetch(url, { ...base, dispatcher: pinnedAgent(addrs, opts.tls) } as any) as unknown as Promise<Response>;
}
