import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { PUBLIC_CORS_ORIGINS, RATE_LIMIT_PER_MIN, TRUST_PROXY_HOPS } from './config.js';

// ─── Public gateway middleware (/v1 only) ───────────────────────────────────────
// Read-mostly public API: no cookies/credentials are ever used, so CORS is open by default
// (PUBLIC_CORS_ORIGINS narrows it). Rate limiting is in-memory per process — good enough for
// one aggregator instance; put a shared limiter at the edge if this is ever scaled out.

export const publicCors: RequestHandler = (req, res, next) => {
  const origin = req.header('origin');
  const allowAll = PUBLIC_CORS_ORIGINS.includes('*');
  if (origin && (allowAll || PUBLIC_CORS_ORIGINS.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', allowAll ? '*' : origin);
    if (!allowAll) res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
  next();
};

/** Client IP: socket address, or the Nth-from-right X-Forwarded-For entry behind trusted proxies. */
export function clientIp(req: Request, hops = TRUST_PROXY_HOPS): string {
  if (hops > 0) {
    const xff = (req.header('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const ip = xff[xff.length - hops];
    if (ip) return ip;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

export function rateLimit(max = RATE_LIMIT_PER_MIN, windowMs = 60_000): RequestHandler {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k); // bound memory
    const key = clientIp(req);
    let h = hits.get(key);
    if (!h || h.reset <= now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    h.n += 1;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - h.n)));
    if (h.n > max) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests' } });
      return;
    }
    next();
  };
}
