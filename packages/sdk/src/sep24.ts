import { z } from 'zod';
import { type IssuedAsset } from './assets.js';
import { type ClientContext, parseWire } from './context.js';
import type { AnchorDirectory } from './directory.js';
import { AuthError, InvalidParameterError, InvalidResponseError, SessionExpiredError, UnsupportedAssetError } from './errors.js';
import { parseAmount } from './money.js';
import type { Session } from './sessions.js';
import { type AnchorTransaction, type TransactionHint, normalizeTransaction, wireTransactionResponse } from './transactionModel.js';

export type Sep24Kind = 'deposit' | 'withdrawal';

/**
 * A started SEP-24 flow. `url` is the anchor's INTERACTIVE page (KYC, payment details): show it
 * to the user in a popup/webview — the SDK deliberately does not and cannot complete it for them.
 * It may embed a short-lived token, so treat it as a secret: don't log it or put it in analytics.
 */
export interface InteractiveTransaction {
  readonly id: string;
  readonly kind: Sep24Kind;
  readonly url: string;
  readonly anchorId: string;
  readonly network: string;
  readonly account: string;
  readonly asset: IssuedAsset;
  /** Present only if the caller specified an amount up front (it may also be entered inside the interactive flow). */
  readonly requestedAmount?: string;
}

const interactiveSchema = z.object({
  type: z.literal('interactive_customer_info_needed'),
  url: z.string().min(1).max(4096),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
}).passthrough();

/**
 * The interactive URL is where we send the user to type identity documents and payment details,
 * so it must belong to the anchor we authenticated with: https (or local/opted-in http), the
 * anchor's own host, no embedded credentials.
 */
export function validateInteractiveUrl(raw: string, homeDomain: string, allowInsecureHttp: boolean): string {
  const bad = (why: string) => new InvalidResponseError(`The anchor returned an unsafe interactive URL (${why})`);
  let u: URL;
  try { u = new URL(raw); } catch { throw bad('not a URL'); }
  if (u.username || u.password) throw bad('credentials in URL');
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (local || allowInsecureHttp))) throw bad('not https');
  if (u.host !== homeDomain) throw bad('not on the anchor\'s own domain');
  return u.toString();
}

export interface StartOptions { asset: IssuedAsset; amount?: string; signal?: AbortSignal }

/** Shared SEP-24 plumbing (internal). */
export class Sep24Api {
  constructor(readonly ctx: ClientContext, readonly directory: AnchorDirectory) {}

  /** The session must be for THIS network, unexpired, and for the anchor's current home domain. */
  async requireSession(session: Session, signal?: AbortSignal) {
    if (session.network !== this.ctx.config.network) throw new InvalidParameterError('This session is for a different network than this client');
    if (session.isExpired) throw new SessionExpiredError();
    const resolved = await this.directory.resolve(session.anchorId, signal);
    if (resolved.anchor.homeDomain !== session.homeDomain) throw new InvalidParameterError('This session no longer matches the anchor\'s home domain: authenticate again');
    if (!resolved.transferServer) throw new AuthError('anchor_misconfigured', 'The anchor\'s stellar.toml has no TRANSFER_SERVER_SEP0024');
    return { resolved, transferServer: resolved.transferServer };
  }

  async start(kind: Sep24Kind, session: Session, o: StartOptions): Promise<InteractiveTransaction> {
    if (o.asset.kind !== 'stellar') throw new InvalidParameterError('`asset` must be an issued Stellar asset (code + issuer)');
    const amount = o.amount === undefined ? undefined : parseAmount(o.amount);
    const { resolved, transferServer } = await this.requireSession(session, o.signal);
    // The registry must list THIS code AND issuer: a same-ticker asset from another issuer is a different asset.
    if (!resolved.anchor.assets.some((a) => a.code === o.asset.code && a.issuer === o.asset.issuer)) {
      throw new UnsupportedAssetError(`Anchor "${session.anchorId}" does not offer ${o.asset.code} from that issuer`);
    }
    const base = transferServer.toString().replace(/\/+$/, '');
    const path = `/transactions/${kind === 'deposit' ? 'deposit' : 'withdraw'}/interactive`;
    const raw = await this.ctx.httpFor(base).post<unknown>(path, {
      body: { asset_code: o.asset.code, asset_issuer: o.asset.issuer, account: session.account, ...(amount ? { amount } : {}) },
      authorization: session.authorizationFor(`${base}${path}`),
      signal: o.signal,   // a write: never auto-retried
    });
    const r = parseWire(interactiveSchema, raw, { method: 'POST', path });
    return Object.freeze({
      id: r.id, kind, url: validateInteractiveUrl(r.url, session.homeDomain, this.ctx.allowInsecureHttp),
      anchorId: session.anchorId, network: this.ctx.config.network, account: session.account, asset: o.asset,
      ...(amount ? { requestedAmount: amount } : {}),
    });
  }

  /** One transaction, validated: id echoed correctly, right kind, owned by this session's account, asset issuer consistent. */
  async fetch(session: Session, id: string, o: { kind?: Sep24Kind; hint?: TransactionHint; signal?: AbortSignal } = {}): Promise<AnchorTransaction> {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new InvalidParameterError('Invalid transaction id');
    const { transferServer } = await this.requireSession(session, o.signal);
    const base = transferServer.toString().replace(/\/+$/, '');
    const raw = await this.ctx.httpFor(base).get<unknown>('/transaction', {
      query: { id }, authorization: session.authorizationFor(`${base}/transaction`), signal: o.signal,
    });
    const w = parseWire(wireTransactionResponse, raw, { method: 'GET', path: '/transaction' }).transaction;
    if (w.id !== id) throw new InvalidResponseError('The anchor answered for a different transaction');
    if (o.kind && w.kind !== o.kind) throw new InvalidResponseError(`Expected a ${o.kind} but the anchor returned a ${w.kind}`);
    return normalizeTransaction(w, { account: session.account, hint: o.hint });
  }
}
