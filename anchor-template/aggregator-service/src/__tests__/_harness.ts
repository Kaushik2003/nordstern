import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';

// Real Postgres in a throwaway container (same convention as business-server). The aggregator
// reads DATABASE_URL at import, so set env here, THEN dynamically import modules under test.
export interface TestDb { container: StartedPostgreSqlContainer; stop: () => Promise<void>; url: string }

export async function startTestDb(): Promise<TestDb> {
  const container = await new PostgreSqlContainer('postgres:15').start();
  const url = container.getConnectionUri();
  process.env.DATABASE_URL = url;
  const { runMigrations } = await import('../migrate.js');
  await runMigrations();
  const db = await import('../db.js');
  return { container, url, stop: async () => { await db.pool.end().catch(() => {}); await container.stop(); } };
}

export interface FakeAnchor { port: number; close: () => Promise<void>; hits: string[] }

/** A stand-in anchor: business-server rate/health endpoints + a stellar.toml. */
export async function fakeAnchor(o: { rate?: string; passphrase?: string; limits?: { min: number; max: number }; quote?: 'down' | 'garbage' | 'zero'; meta?: Record<string, unknown> } = {}): Promise<FakeAnchor> {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const json = (b: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (req.url === '/api/quote' && o.quote === 'down') { res.statusCode = 503; return void res.end(); }
    if (req.url === '/api/quote' && o.quote === 'garbage') return json({ inrPerUnit: 'abc', source: 'x' });
    if (req.url === '/api/quote' && o.quote === 'zero') return json({ inrPerUnit: '0', source: 'x' });
    if (req.url === '/api/quote') return json({ inrPerUnit: o.rate ?? '90.00', source: 'test-rate', ...(o.meta ?? {}), ...(o.limits ? { minAmount: o.limits.min, maxAmount: o.limits.max } : {}) });
    if (req.url === '/health' || req.url === '/admin/summary') return json({ status: 'ok' });
    if (req.url === '/.well-known/stellar.toml') {
      res.setHeader('content-type', 'text/plain');
      return void res.end(`NETWORK_PASSPHRASE="${o.passphrase ?? 'Test SDF Network ; September 2015'}"\n` +
        `TRANSFER_SERVER_SEP0024="http://localhost:${port}/sep24"\nWEB_AUTH_ENDPOINT="http://localhost:${port}/auth"\n`);
    }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { port, hits, close: () => new Promise((r) => server.close(() => r())) };
}

export async function serve(app: import('express').Express): Promise<{ url: string; close: () => Promise<void> }> {
  const server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((r) => server.close(() => r())) };
}
