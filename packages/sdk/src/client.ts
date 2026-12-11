import { AnchorsResource } from './anchors.js';
import { AnchorDirectory } from './directory.js';
import { type ClientOptions, type ResolvedConfig, resolveConfig } from './config.js';
import type { ClientContext } from './context.js';
import { HttpClient } from './http.js';
import { createFlows, type DepositsResource, type WithdrawalsResource } from './flows.js';
import { HorizonClient } from './horizon.js';
import { Payments } from './payments.js';
import { QuotesResource } from './quotes.js';
import { Sep24Api } from './sep24.js';
import { TransactionsResource } from './transactions.js';
import { SessionsResource } from './sessions.js';
import { QrPayClient, type QrPayClientOptions } from './qrpay/client.js';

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
  readonly deposits: DepositsResource;
  readonly withdrawals: WithdrawalsResource;
  readonly transactions: TransactionsResource;
  /** International QR payments (testnet, classic wallets): `ns.qrPay({ baseUrl, token })`. A separate capability from deposits/withdrawals. */
  readonly qrPay: (options: QrPayClientOptions) => QrPayClient;

  constructor(options: ClientOptions = {}) {
    this.config = Object.freeze(resolveConfig(options));
    this.qrPay = (o) => new QrPayClient({ fetch: options.fetch, timeoutMs: options.timeoutMs, allowInsecureHttp: options.allowInsecureHttp, now: options.now, sleep: options.sleep, ...o });
    const httpFor = (baseUrl: string) => new HttpClient({
      baseUrl, fetch: options.fetch, timeoutMs: options.timeoutMs, maxRetries: options.maxRetries, allowInsecureHttp: options.allowInsecureHttp, sleep: options.sleep,
    });
    const ctx: ClientContext = {
      config: this.config,
      now: options.now ?? Date.now,
      sleep: options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      http: httpFor(this.config.aggregatorUrl),
      httpFor,
      allowInsecureHttp: options.allowInsecureHttp === true,
    };
    this.anchors = new AnchorsResource(ctx);
    this.quotes = new QuotesResource(ctx);
    const directory = new AnchorDirectory(ctx, this.anchors);
    this.sessions = new SessionsResource(ctx, directory);
    const sep24 = new Sep24Api(ctx, directory);
    const flows = createFlows(ctx, sep24, new Payments(ctx, new HorizonClient(ctx)));
    this.transactions = new TransactionsResource(ctx, sep24);
    this.deposits = flows.deposits;
    this.withdrawals = flows.withdrawals;
  }
}
