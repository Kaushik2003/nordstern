import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientIp, publicCors, rateLimit } from '../gateway.js';
import { serve } from './_harness.js';

describe('public gateway middleware', () => {
  let srv: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    const app = express();
    app.use(publicCors, rateLimit(3, 60_000));
    app.get('/x', (_req, res) => res.json({ ok: true }));
    srv = await serve(app);
  });
  afterAll(() => srv.close());

  it('answers CORS preflight and sets ACAO on responses', async () => {
    const pre = await fetch(`${srv.url}/x`, { method: 'OPTIONS', headers: { origin: 'https://app.example', 'access-control-request-method': 'POST' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('*');
    expect(pre.headers.get('access-control-allow-methods')).toContain('POST');
    const res = await fetch(`${srv.url}/x`, { headers: { origin: 'https://app.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('rate-limits per client with 429 + Retry-After', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await fetch(`${srv.url}/x`)).status);
    expect(codes).toContain(429);
    const limited = await fetch(`${srv.url}/x`);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    expect((await limited.json()).error.code).toBe('rate_limited');
  });

  it('clientIp ignores X-Forwarded-For unless proxies are trusted (no spoofed bypass)', () => {
    const req: any = { header: () => '1.2.3.4, 9.9.9.9', socket: { remoteAddress: '10.0.0.5' } };
    expect(clientIp(req, 0)).toBe('10.0.0.5');
    expect(clientIp(req, 1)).toBe('9.9.9.9'); // the entry appended by OUR proxy, not the client-supplied first one
  });
});
