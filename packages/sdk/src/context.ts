import type { ZodTypeAny, z } from 'zod';
import type { ResolvedConfig } from './config.js';
import { InvalidResponseError, NetworkMismatchError } from './errors.js';
import type { HttpClient } from './http.js';

/** Shared, internal wiring handed to each resource. */
export interface ClientContext {
  http: HttpClient;
  config: ResolvedConfig;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** A client for ANOTHER origin (an anchor's SEP endpoints) with the same safety policy as `http`. */
  httpFor: (baseUrl: string) => HttpClient;
  allowInsecureHttp: boolean;
}

/**
 * Runtime validation of EVERY server answer. TypeScript types vanish at runtime; a wrong or
 * hostile response must fail here, loudly, instead of flowing into money maths. The error names
 * the offending field paths but never echoes values (they could be attacker-controlled).
 */
export function parseWire<S extends ZodTypeAny>(schema: S, data: unknown, where: { method: string; path: string }): z.output<S> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const paths = [...new Set(r.error.issues.map((i) => i.path.join('.') || '(root)'))].slice(0, 5).join(', ');
  throw new InvalidResponseError(`Unexpected response shape from the API (invalid: ${paths})`, { context: where });
}

export function assertNetwork(expected: string, actual: string, what: string, where: { method: string; path: string }): void {
  if (expected !== actual) throw new NetworkMismatchError(expected, actual, { what, context: where });
}
