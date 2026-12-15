import BigNumber from 'bignumber.js';
import { z } from 'zod';
import type { IssuedAsset } from './assets.js';
import { type ClientContext, parseWire } from './context.js';
import { ApiError, NetworkError, NetworkMismatchError, NotFoundError, RateLimitedError, ServiceUnavailableError, TimeoutError } from './errors.js';
import { validateBaseUrl } from './http.js';
import type { HttpClient } from './http.js';

// ─── Horizon: the only chain I/O the SDK does ──────────────────────────────────
// Used to (1) read an account's sequence + balances before building a transaction, (2) submit a
// transaction the WALLET signed, (3) look a transaction up by hash to resolve an uncertain submit.
// Every answer is schema-validated; the Horizon network passphrase is verified before first use.

const amount = z.string().regex(/^\d{1,18}(\.\d{1,7})?$/);
const balance = z.object({
  asset_type: z.string(),
  asset_code: z.string().optional(),
  asset_issuer: z.string().optional(),
  balance: amount,
  selling_liabilities: amount.optional(),
  is_authorized: z.boolean().optional(),
}).passthrough();
const accountSchema = z.object({
  sequence: z.string().regex(/^\d{1,19}$/),
  subentry_count: z.number().int().min(0),
  num_sponsoring: z.number().int().min(0).optional(),
  num_sponsored: z.number().int().min(0).optional(),
  balances: z.array(balance).max(1000),
}).passthrough();
const rootSchema = z.object({ network_passphrase: z.string() }).passthrough();
const txSchema = z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/), successful: z.boolean(), ledger: z.number().int().min(0) }).passthrough();

export interface HorizonAccount {
  sequence: string;
  /** Spendable XLM after the base reserve and selling liabilities. May be negative if the account is under-reserved. */
  spendableNative: BigNumber;
  /** `undefined` = no trustline. */
  trustline(asset: IssuedAsset): { available: BigNumber; authorized: boolean } | undefined;
}

export interface SubmitResult { hash: string; ledger: number; successful: boolean }

export class HorizonClient {
  readonly #http: HttpClient;
  #verified: Promise<void> | undefined;
  constructor(private readonly ctx: ClientContext) {
    this.#http = ctx.httpFor(validateBaseUrl(ctx.config.horizonUrl, ctx.allowInsecureHttp));
  }

  /** Once per client: refuse to talk to a Horizon on a different network. A failed check is retried next time. */
  verifyNetwork(signal?: AbortSignal): Promise<void> {
    this.#verified ??= (async () => {
      const root = parseWire(rootSchema, await this.#http.get<unknown>('/', { signal }), { method: 'GET', path: '/' });
      if (root.network_passphrase !== this.ctx.config.networkPassphrase) {
        throw new NetworkMismatchError(this.ctx.config.network, 'a different network', { what: 'Horizon' });
      }
    })().catch((e) => { this.#verified = undefined; throw e; });
    return this.#verified;
  }

  /** `undefined` if the account does not exist. */
  async loadAccount(address: string, signal?: AbortSignal): Promise<HorizonAccount | undefined> {
    await this.verifyNetwork(signal);
    const path = `/accounts/${address}`;
    let raw: unknown;
    try { raw = await this.#http.get<unknown>(path, { signal }); } catch (e) { if (e instanceof NotFoundError) return undefined; throw e; }
    const a = parseWire(accountSchema, raw, { method: 'GET', path });
    const native = a.balances.find((b) => b.asset_type === 'native');
    const reserve = new BigNumber(2 + a.subentry_count + (a.num_sponsoring ?? 0) - (a.num_sponsored ?? 0)).times('0.5');
    const spendableNative = new BigNumber(native?.balance ?? 0).minus(reserve).minus(native?.selling_liabilities ?? 0);
    return {
      sequence: a.sequence,
      spendableNative,
      trustline: (asset) => {
        const b = a.balances.find((x) => x.asset_code === asset.code && x.asset_issuer === asset.issuer && x.asset_type !== 'native');
        return b ? { available: new BigNumber(b.balance).minus(b.selling_liabilities ?? 0), authorized: b.is_authorized !== false } : undefined;
      },
    };
  }

  /** `undefined` = Horizon has no such transaction (yet, or ever). */
  async findTransaction(hash: string, signal?: AbortSignal): Promise<{ successful: boolean; ledger: number } | undefined> {
    await this.verifyNetwork(signal);
    const path = `/transactions/${hash}`;
    try {
      const t = parseWire(txSchema, await this.#http.get<unknown>(path, { signal }), { method: 'GET', path });
      return t.hash === hash ? { successful: t.successful, ledger: t.ledger } : undefined;
    } catch (e) { if (e instanceof NotFoundError) return undefined; throw e; }
  }

  /**
   * Submit a signed transaction. NEVER retried here: a repeat submit of a payment is exactly the
   * duplicate we must not risk. Callers classify the outcome with `isDefinitiveRejection`.
   */
  async submit(xdr: string, signal?: AbortSignal): Promise<SubmitResult> {
    await this.verifyNetwork(signal);
    const path = '/transactions';
    return parseWire(txSchema, await this.#http.post<unknown>(path, { form: { tx: xdr }, signal, retry: 'never' }), { method: 'POST', path });
  }
}

/**
 * Did Horizon DEFINITELY reject the submission (so the transaction was not applied)? Only a
 * structured 4xx answer counts. Timeouts, dropped connections, 5xx/504 and rate limits say
 * nothing about whether the network accepted the transaction, so they are "uncertain".
 * (`tx_bad_seq` is also what a REPEAT of an already-applied transaction returns, so callers must
 * still look the hash up before concluding anything from it.)
 */
export function isDefinitiveRejection(e: unknown): e is ApiError {
  if (!(e instanceof ApiError)) return false;
  if (e instanceof ServiceUnavailableError || e instanceof RateLimitedError) return false;
  const status = e.context.status;
  return status !== undefined && status >= 400 && status < 500;
}

/** Result codes Horizon attached to a rejection, e.g. { transaction: 'tx_bad_seq', operations: [...] }. */
export function resultCodes(e: ApiError): { transaction?: string; operations?: string[] } {
  const d = e.context.details as { transaction?: unknown; operations?: unknown } | undefined;
  return {
    transaction: typeof d?.transaction === 'string' ? d.transaction : undefined,
    operations: Array.isArray(d?.operations) ? d.operations.filter((x): x is string => typeof x === 'string') : undefined,
  };
}

export const isUncertain = (e: unknown): boolean => e instanceof NetworkError || e instanceof TimeoutError || e instanceof ServiceUnavailableError || e instanceof RateLimitedError || (e instanceof ApiError && !isDefinitiveRejection(e));
