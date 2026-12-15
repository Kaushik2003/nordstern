import { afterEach, describe, expect, it, vi } from 'vitest';

// platform-api must refuse to start with session cookies that browsers would also send over plain http.
const KEYS = ['NODE_ENV', 'ANCHOR_PUBLIC_SCHEME', 'COOKIE_SECURE', 'DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'SERVICE_SECRET', 'ADMIN_USERNAME', 'ADMIN_PASSWORD'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } vi.resetModules(); });
async function load(env: Record<string, string>) {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, { DATABASE_URL: 'postgres://u:p@localhost/db', JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), SERVICE_SECRET: 'svc-' + 'c'.repeat(30), ADMIN_USERNAME: 'operator', ADMIN_PASSWORD: 'p'.repeat(20) }, env);
  vi.resetModules(); try { await import('../env.js'); return 'ok'; } catch (e) { return /COOKIE_SECURE/.test((e as Error).message) ? 'refused' : `other:${(e as Error).message.slice(0, 60)}`; }
}
describe('cookie security at boot', () => {
  it('refuses https or production without COOKIE_SECURE=true', async () => {
    expect(await load({ ANCHOR_PUBLIC_SCHEME: 'https' })).toBe('refused'); expect(await load({ NODE_ENV: 'production' })).toBe('refused'); expect(await load({ NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toBe('refused');
  });
  it('accepts secure cookies on https/production and plain http in development', async () => {
    expect(await load({ ANCHOR_PUBLIC_SCHEME: 'https', COOKIE_SECURE: 'true' })).toBe('ok'); expect(await load({ NODE_ENV: 'production', COOKIE_SECURE: 'true' })).toBe('ok'); expect(await load({})).toBe('ok');
  });
});
