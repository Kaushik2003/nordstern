import { Router, type Request, type Response } from 'express';
import BigNumber from 'bignumber.js';
import { StrKey } from '@stellar/stellar-sdk';
import { pool } from './db.js';
import { NETWORK, SUPPORTED_FIAT } from './config.js';
import { publicCors, rateLimit } from './gateway.js';
import { createQuotesV1, QuoteError, quoteRowToV1, resolveLimits, type QuoteRequest } from './quoteV1.js';

// ─── /v1 — the public, versioned read API (what @nordstern/sdk consumes) ────────
// Legacy un-prefixed routes (sdk.ts) keep their exact shapes for existing apps. /v1:
//   • camelCase everywhere, money as decimal strings, issuer-qualified assets
//   • one error shape: { error: { code, message } } — internal error text never leaks
//   • read-only except POST /v1/quotes (writes a short-lived indicative quote row)
//   • never exposes internal URLs (api_url) — only what a client needs to talk to the anchor

export const v1Router = Router();
v1Router.use('/v1', publicCors, rateLimit());

const fail = (res: Response, status: number, code: string, message: string) =>
  res.status(status).json({ error: { code, message } });

const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) =>
  fn(req, res).catch((err) => {
    console.error('[aggregator] /v1 error:', err);
    fail(res, 500, 'internal_error', 'Internal error');
  });

function anchorView(r: Record<string, any>) {
  const caps = r.capabilities ?? {};
  const codes: string[] = caps.supportedAssets ?? [];
  const scheme = /localhost|127\.0\.0\.1/.test(r.domain) ? 'http' : 'https';
  return {
    id: r.id,
    name: r.name,
    homeDomain: r.domain,
    network: r.network,
    status: r.status,
    available: r.status === 'active' && r.current_availability === true,
    regions: r.regions ?? [],
    // Single-asset anchors (today's provisioner output) carry their issuer; with >1 asset
    // we can't attribute one issuer to each, so it is omitted rather than guessed.
    assets: codes.map((code) => ({ code, ...(codes.length === 1 && caps.assetIssuer ? { issuer: caps.assetIssuer } : {}) })),
    rails: caps.supportedRails ?? [],
    settlementModel: caps.settlementModel ?? null,
    // Registration-time bounds only (asset units); a quote carries the anchor's LIVE limits.
    limits: resolveLimits(null, r.limits ?? {}),
    stellarTomlUrl: `${scheme}://${r.domain}/.well-known/stellar.toml`,
  };
}

const ANCHOR_COLS = 'id, name, domain, status, regions, capabilities, limits, current_availability, network';

v1Router.get('/v1/anchors', wrap(async (req, res) => {
  const { asset, rail, region } = req.query as Record<string, string | undefined>;
  const { rows } = await pool.query(
    `SELECT ${ANCHOR_COLS} FROM aggregator.anchors WHERE network = $1 AND status = 'active' ORDER BY name`, [NETWORK]);
  let anchors = rows.map(anchorView);
  if (asset) anchors = anchors.filter((a) => a.assets.some((x) => x.code === asset));
  if (rail) anchors = anchors.filter((a) => a.rails.includes(rail));
  if (region) anchors = anchors.filter((a) => a.regions.length === 0 || a.regions.includes(region));
  res.json({ network: NETWORK, anchors });
}));

v1Router.get('/v1/anchors/:id', wrap(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${ANCHOR_COLS} FROM aggregator.anchors WHERE id = $1 AND network = $2`, [req.params.id, NETWORK]);
  if (rows.length === 0) { fail(res, 404, 'anchor_not_found', 'Anchor not found'); return; }
  res.json(anchorView(rows[0]));
}));

v1Router.get('/v1/capabilities', wrap(async (_req, res) => {
  const { rows } = await pool.query(`SELECT capabilities FROM aggregator.anchors WHERE status = 'active' AND network = $1`, [NETWORK]);
  const uniq = (k: string) => [...new Set(rows.flatMap((r) => (r.capabilities?.[k] as string[]) ?? []))].sort();
  res.json({ network: NETWORK, assets: uniq('supportedAssets'), rails: uniq('supportedRails'), banks: uniq('supportedBanks') });
}));

v1Router.get('/v1/health', wrap(async (_req, res) => {
  await pool.query('SELECT 1');
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS total, COALESCE(SUM(CASE WHEN current_availability THEN 1 ELSE 0 END),0)::int AS healthy
       FROM aggregator.anchors WHERE network = $1`, [NETWORK]);
  res.json({ status: 'up', network: NETWORK, anchors: rows[0] });
}));

// ── Quotes ──────────────────────────────────────────────────────────────────────
const DEC = /^\d{1,12}(\.\d{1,7})?$/;
const CODE = /^[A-Za-z0-9]{1,12}$/;

function parseQuoteBody(b: any): QuoteRequest | string {
  if (!b || typeof b !== 'object') return 'JSON body required';
  if (b.side !== 'buy' && b.side !== 'sell') return 'side must be "buy" or "sell"';
  if (typeof b.amount !== 'string' || !DEC.test(b.amount) || new BigNumber(b.amount).lte(0)) return 'amount must be a positive decimal string (max 7 decimals)';
  if (b.side === 'buy' && !/^\d{1,12}(\.\d{1,2})?$/.test(b.amount)) return 'fiat amount allows at most 2 decimals';
  if (typeof b.fiat !== 'string' || !/^[A-Z]{3}$/.test(b.fiat)) return 'fiat must be a 3-letter ISO currency code';
  if (!SUPPORTED_FIAT.includes(b.fiat)) return `UNSUPPORTED_CURRENCY:${b.fiat} is not supported (supported: ${SUPPORTED_FIAT.join(', ')})`;
  const a = b.asset;
  if (!a || typeof a.code !== 'string' || !CODE.test(a.code)) return 'asset.code is required';
  if (a.issuer !== undefined && !(typeof a.issuer === 'string' && StrKey.isValidEd25519PublicKey(a.issuer))) return 'asset.issuer must be a valid Stellar public key';
  if (typeof b.rail !== 'string' || !b.rail || b.rail.length > 50) return 'rail is required';
  if (b.region !== undefined && (typeof b.region !== 'string' || b.region.length > 50)) return 'region must be a short string';
  return { side: b.side, amount: b.amount, fiat: b.fiat, asset: { code: a.code, issuer: a.issuer }, rail: b.rail, region: b.region };
}

v1Router.post('/v1/quotes', wrap(async (req, res) => {
  const parsed = parseQuoteBody(req.body);
  if (typeof parsed === 'string') {
    if (parsed.startsWith('UNSUPPORTED_CURRENCY:')) { fail(res, 400, 'unsupported_currency', parsed.slice('UNSUPPORTED_CURRENCY:'.length)); return; }
    fail(res, 400, 'invalid_request', parsed); return;
  }
  try {
    const { quotes, unavailable } = await createQuotesV1(parsed);
    // `unavailable` is additive: anchors that were eligible but could not be priced right now (never silently dropped).
    res.json({ network: NETWORK, quotes, unavailable });
  } catch (err) {
    if (err instanceof QuoteError) {
      if (err.code === 'rate_unavailable') { res.status(503).json({ error: { code: err.code, message: err.message, details: err.details } }); return; }
      if (err.code === 'amount_out_of_limits') { res.status(422).json({ error: { code: err.code, message: err.message, details: err.details } }); return; }
      fail(res, 404, err.code, 'No anchor supports that asset, rail or region'); return;
    }
    // rankRoutes throws plain Errors when the registry has nothing matching.
    if (/No (eligible|active) anchors/.test((err as Error).message)) { fail(res, 404, 'no_eligible_anchor', 'No anchor supports that asset, rail, region or amount'); return; }
    throw err;
  }
}));

v1Router.get('/v1/quotes/:id', wrap(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) { fail(res, 404, 'quote_not_found', 'Quote not found'); return; }
  const { rows } = await pool.query(
    `SELECT q.*, a.name AS anchor_name FROM aggregator.quotes q JOIN aggregator.anchors a ON a.id = q.anchor_id WHERE q.id = $1`, [req.params.id]);
  const quote = rows[0] && quoteRowToV1(rows[0]);
  if (!quote) { fail(res, 404, 'quote_not_found', 'Quote not found'); return; }
  res.json({ network: NETWORK, ...quote });
}));
