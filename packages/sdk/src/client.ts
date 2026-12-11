import { AnchorsResource } from './anchors.js';
import { type ClientOptions, type ResolvedConfig, resolveConfig } from './config.js';
import type { ClientContext } from './context.js';
import { HttpClient } from './http.js';
import { QuotesResource } from './quotes.js';
import { SessionsResource } from './sessions.js';

/**
 * Entry point. `network` defaults to `testnet`; the aggregator URL is configurable and the
 * network the API reports is VERIFIED on every response — a gateway that serves a different
 * network than you configured raises `NetworkMismatchError` instead of being trusted.
 *
 * ```ts
 * const ns = new Nordstern({ aggregatorUrl: 'https://agg.example.com' });
 * const anchors = await ns.anchors.list({ rail: 'UPI' });
 * ```
 */
export class Nordstern {
  readonly config: Readonly<ResolvedConfig>;
  readonly anchors: AnchorsResource;
  readonly quotes: QuotesResource;
  readonly sessions: SessionsResource;

  constructor(options: ClientOptions = {}) {
    this.config = Object.freeze(resolveConfig(options));
    const httpFor = (baseUrl: string) => new HttpClient({
      baseUrl, fetch: options.fetch, timeoutMs: options.timeoutMs, maxRetries: options.maxRetries, allowInsecureHttp: options.allowInsecureHttp,
    });
    const ctx: ClientContext = {
      config: this.config,
      now: options.now ?? Date.now,
      http: httpFor(this.config.aggregatorUrl),
      httpFor,
      allowInsecureHttp: options.allowInsecureHttp === true,
    };
    this.anchors = new AnchorsResource(ctx);
    this.quotes = new QuotesResource(ctx);
    this.sessions = new SessionsResource(ctx, this.anchors);
  }
}
