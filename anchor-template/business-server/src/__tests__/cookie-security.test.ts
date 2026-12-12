import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertCookieSecurity } from '../bootGuard.js';

// Session cookies must be Secure on any https / production deployment of the standalone kit; the process refuses to start otherwise.
const KEYS = ['AUTH_MODE', 'PUBLIC_BASE_URL', 'NODE_ENV', 'COOKIE_SECURE'] as const;
const saved: Record<string, string | undefined> = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } vi.restoreAllMocks(); });
const run = (env: Partial<Record<(typeof KEYS)[number], string>>) => {
  for (const k of KEYS) delete process.env[k]; Object.assign(process.env, env);
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => { throw new Error('EXIT'); }) as never); vi.spyOn(console, 'error').mockImplementation(() => {});
  try { assertCookieSecurity(); return 'ok'; } catch (e) { return (e as Error).message === 'EXIT' ? 'refused' : 'error'; } finally { exit.mockRestore(); }
};
describe('assertCookieSecurity', () => {
  it('refuses local auth on https or production without COOKIE_SECURE=true', () => {
    expect(run({ AUTH_MODE: 'local', PUBLIC_BASE_URL: 'https://demo.example.com' })).toBe('refused'); expect(run({ AUTH_MODE: 'local', NODE_ENV: 'production' })).toBe('refused');
    expect(run({ AUTH_MODE: 'local', PUBLIC_BASE_URL: 'https://demo.example.com', COOKIE_SECURE: 'false' })).toBe('refused');
  });
  it('accepts it when secure, on plain-http local development, and in platform mode (platform-api owns those cookies)', () => {
    expect(run({ AUTH_MODE: 'local', PUBLIC_BASE_URL: 'https://demo.example.com', COOKIE_SECURE: 'true' })).toBe('ok'); expect(run({ AUTH_MODE: 'local', PUBLIC_BASE_URL: 'http://localhost:3000' })).toBe('ok');
    expect(run({ AUTH_MODE: 'platform', PUBLIC_BASE_URL: 'https://x.example.com', NODE_ENV: 'production' })).toBe('ok');
  });
});
