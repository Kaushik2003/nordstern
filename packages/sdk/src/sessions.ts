import { z } from 'zod';
import type { AnchorDirectory } from './directory.js';
import { raceAbort } from './abort.js';
import { type ClientContext, parseWire } from './context.js';
import {
  AbortedError, ApiError, AuthError, InvalidParameterError, NetworkMismatchError, NordsternError, SessionExpiredError, WalletRejectedError,
} from './errors.js';
import { classifyAccount, validateChallenge, validateSignedChallenge } from './sep10.js';
import { type NetworkName, networkFromPassphrase } from './config.js';
import { type ContractWalletAdapter, type WalletAdapter, isContractWallet } from './wallet.js';
import * as sep45 from './sep45.js';

const SESSION_SKEW_MS = 30_000;   // treat a token as expired slightly early
const TOKEN_MAX_BYTES = 8_192;

/**
 * An authenticated session with ONE anchor, for ONE account, on ONE network.
 *
 * The bearer token is a true private field: it is not enumerable, not serialized (`toJSON`), not
 * shown by console.log / util.inspect, and the only way to use it is `authorizationFor(url)`, which
 * refuses unless the URL is on THIS anchor's home domain and the session is still valid. A session
 * object therefore cannot be replayed against another anchor, host or network by mistake.
 */
export class Session {
  readonly authMethod: 'sep10' | 'sep45';
  readonly anchorId: string;
  readonly homeDomain: string;
  readonly network: NetworkName;
  readonly account: string;
  readonly expiresAt: Date;
  readonly #token: string;
  readonly #now: () => number;

  /** @internal — created by `sessions.open`. */
  constructor(p: { anchorId: string; homeDomain: string; network: NetworkName; account: string; expiresAt: Date; token: string; now: () => number; authMethod?: 'sep10' | 'sep45' }) {
    this.authMethod = p.authMethod ?? 'sep10';
    this.anchorId = p.anchorId; this.homeDomain = p.homeDomain; this.network = p.network; this.account = p.account;
    this.expiresAt = p.expiresAt; this.#token = p.token; this.#now = p.now;
    Object.freeze(this);
  }

  get isExpired(): boolean { return this.expiresAt.getTime() - SESSION_SKEW_MS <= this.#now(); }

  /** `Authorization` header value, for requests to this anchor's own host ONLY. */
  authorizationFor(url: string | URL): string {
    if (this.isExpired) throw new SessionExpiredError();
    let host: string;
    try { host = new URL(url).host; } catch { throw new InvalidParameterError('Invalid URL'); }
    if (host !== this.homeDomain) {
      throw new InvalidParameterError('This session belongs to a different anchor host; the token was not sent');
    }
    return `Bearer ${this.#token}`;
  }

  matches(q: { anchorId?: string; account?: string; network?: NetworkName }): boolean {
    return (q.anchorId === undefined || q.anchorId === this.anchorId) && (q.account === undefined || q.account === this.account)
      && (q.network === undefined || q.network === this.network);
  }

  toJSON() { return { authMethod: this.authMethod, anchorId: this.anchorId, homeDomain: this.homeDomain, network: this.network, account: this.account, expiresAt: this.expiresAt.toISOString() }; }
  // Node's util.inspect hook by well-known symbol (no `node:util` import: this file ships to browsers).
  [Symbol.for('nodejs.util.inspect.custom')]() { return `Session<${this.anchorId}/${this.account.slice(0, 6)}…/${this.network}${this.isExpired ? ' expired' : ''}>`; }
}

const challengeSchema = z.object({ transaction: z.string().min(1).max(20_000), network_passphrase: z.string().max(100).optional() }).passthrough();
const sep45ChallengeSchema = z.object({ authorization_entries: z.string().min(1).max(20_000), network_passphrase: z.string().max(100).optional() }).passthrough();
const tokenSchema = z.object({ token: z.string().min(10).max(TOKEN_MAX_BYTES) }).passthrough();

/** Read exp/sub from a SEP-10 JWT WITHOUT trusting it: the signature is the anchor's (opaque to us); we only sanity-check claims. */
function readTokenClaims(token: string, account: string, nowMs: number): Date {
  const bad = (m: string) => new AuthError('invalid_token', `The anchor issued an unusable token: ${m}`);
  const parts = token.split('.');
  if (parts.length !== 3) throw bad('not a JWT');
  let claims: { sub?: unknown; exp?: unknown };
  try {
    const b64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(parts[1]!.length / 4) * 4, '=');
    claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
  } catch { throw bad('unreadable claims'); }
  if (typeof claims.sub !== 'string' || (claims.sub !== account && !claims.sub.startsWith(`${account}:`))) throw bad('token is for a different account');
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) throw bad('no expiry');
  const exp = new Date(claims.exp * 1000);
  if (exp.getTime() - SESSION_SKEW_MS <= nowMs) throw bad('already expired');
  return exp;
}

export interface OpenSessionOptions {
  anchorId: string;
  /** A classic wallet (SEP-10) or, for a C… account, a `ContractWalletAdapter` (SEP-45). */
  wallet: WalletAdapter | ContractWalletAdapter;
  signal?: AbortSignal;
  /** Skip the cached session and authenticate again. */
  force?: boolean;
}

interface Shared { promise: Promise<Session>; ctrl: AbortController; waiters: number }

export class SessionsResource {
  readonly #sessions = new Map<string, Session>();
  readonly #inflight = new Map<string, Shared>();
  constructor(private readonly ctx: ClientContext, private readonly directory: AnchorDirectory) {}

  /** Cache key: network + anchor + account. Tokens never cross any of the three. */
  private static key(network: string, anchorId: string, account: string) { return `${network}|${anchorId}|${account}`; }

  /** A still-valid cached session, if any. Never triggers authentication. */
  get(q: { anchorId: string; account: string }): Session | undefined {
    const k = SessionsResource.key(this.ctx.config.network, q.anchorId, q.account);
    const s = this.#sessions.get(k);
    if (s && s.isExpired) { this.#sessions.delete(k); return undefined; }
    return s;
  }

  /** Forget cached sessions (all, or one anchor/account). Does not call the anchor. */
  clear(q: { anchorId?: string; account?: string } = {}): void {
    for (const [k, s] of this.#sessions) if (s.matches(q)) this.#sessions.delete(k);
  }

  /**
   * SEP-10 authentication. The wallet is asked to sign ONLY a challenge that passed full validation,
   * and what it returns is re-validated before anything is sent to the anchor.
   * Concurrent calls for the same anchor+account share one wallet prompt; cancelling one caller does
   * not cancel the others, and the prompt is abandoned once every caller has cancelled.
   */
  async open(opts: OpenSessionOptions): Promise<Session> {
    const { anchorId, wallet, signal } = opts;
    if (signal?.aborted) throw new AbortedError();
    const account = await raceAbort(wallet.getPublicKey({ signal }).catch((cause) => { throw new WalletRejectedError('The wallet did not provide an account', { cause }); }), signal);
    const kind = classifyAccount(account);
    if (kind === 'contract' && !isContractWallet(wallet)) throw new InvalidParameterError('A contract (C…) account needs a ContractWalletAdapter (with signAuthEntry) to authenticate with SEP-45');
    if (kind !== 'classic' && kind !== 'contract') throw new InvalidParameterError('Unsupported account: expected a classic (G…) or contract (C…) Stellar address');
    if (kind === 'classic' && typeof (wallet as WalletAdapter).signTransaction !== 'function') throw new InvalidParameterError('A classic (G…) account needs a WalletAdapter (with signTransaction)');

    if (!opts.force) { const cached = this.get({ anchorId, account }); if (cached) return cached; }

    const key = SessionsResource.key(this.ctx.config.network, anchorId, account);
    let shared = this.#inflight.get(key);
    if (!shared) {
      const created: Shared = { promise: undefined as unknown as Promise<Session>, ctrl: new AbortController(), waiters: 0 };
      created.promise = this.authenticate(anchorId, account, wallet, created.ctrl.signal)
        .then((s) => { this.#sessions.set(key, s); return s; })
        .finally(() => { if (this.#inflight.get(key) === created) this.#inflight.delete(key); });
      created.promise.catch(() => {});   // each waiter observes the rejection itself; avoid an unhandled-rejection report
      this.#inflight.set(key, created);
      shared = created;
    }
    const op = shared;
    op.waiters++;
    try {
      return await raceAbort(op.promise, signal);
    } catch (e) {
      // Our own cancellation: stop waiting, and abandon the wallet prompt once NOBODY is waiting.
      if (e instanceof AbortedError && signal?.aborted && --op.waiters === 0) {
        if (this.#inflight.get(key) === op) this.#inflight.delete(key);   // a new caller must start fresh, not join a dying op
        op.ctrl.abort();
      }
      throw e;
    }
  }

  private async authenticate(anchorId: string, account: string, walletAny: WalletAdapter | ContractWalletAdapter, signal: AbortSignal): Promise<Session> {
    if (classifyAccount(account) === 'contract') return this.authenticateContract(anchorId, account, walletAny as ContractWalletAdapter, signal);
    const wallet = walletAny as WalletAdapter;
    const { config, now } = this.ctx;
    // 1+2. Anchor identity (network-verified registry) + its stellar.toml, all bound to its home domain.
    const resolved = await this.directory.resolve(anchorId, signal);
    const homeDomain = resolved.anchor.homeDomain;
    const { signingKey, webAuthEndpoint: endpoint } = resolved;
    if (!signingKey || !endpoint) throw new AuthError('anchor_misconfigured', 'The anchor\'s stellar.toml has no SIGNING_KEY / WEB_AUTH_ENDPOINT');
    const auth = this.ctx.httpFor(endpoint.toString());

    // 3. Challenge: fetch → full validation → wallet signs → re-validate → exchange for a token.
    const rawChallenge = parseWire(challengeSchema, await auth.get<unknown>('', { query: { account, home_domain: homeDomain }, signal }), { method: 'GET', path: 'WEB_AUTH_ENDPOINT' });
    if (rawChallenge.network_passphrase !== undefined && rawChallenge.network_passphrase !== config.networkPassphrase) {
      throw new NetworkMismatchError(config.network, networkFromPassphrase(rawChallenge.network_passphrase) ?? 'an unknown network', { what: 'The anchor\'s challenge' });
    }
    const challenge = validateChallenge({
      challengeXdr: rawChallenge.transaction, serverSigningKey: signingKey, networkPassphrase: config.networkPassphrase,
      homeDomain, webAuthDomain: endpoint.host, clientAccount: account, now: now(),
    });

    // The wallet gets until the challenge expires (minus a margin); then we stop waiting.
    const expiresInMs = Number(challenge.timeBounds!.maxTime) * 1000 - now() - 5_000;
    if (expiresInMs <= 0) throw new AuthError('challenge_expired', 'The challenge is about to expire');
    let signedXdr: string;
    try {
      signedXdr = await raceAbort(
        wallet.signTransaction(challenge.toXDR(), { networkPassphrase: config.networkPassphrase, address: account, signal }),
        signal, { ms: expiresInMs, error: () => new AuthError('challenge_expired', 'The challenge expired before the wallet signed it') },
      );
    } catch (e) {
      if (e instanceof NordsternError) throw e;
      throw new WalletRejectedError(undefined, { cause: e });
    }
    if (typeof signedXdr !== 'string') throw new AuthError('tampered_signature', 'The wallet returned an unexpected value');
    const verifiedXdr = validateSignedChallenge(challenge, signedXdr, account, signingKey, config.networkPassphrase);
    if (Number(challenge.timeBounds!.maxTime) * 1000 <= now()) throw new AuthError('challenge_expired', 'The challenge expired before it could be submitted');

    let tokenRes: z.output<typeof tokenSchema>;
    try {
      tokenRes = parseWire(tokenSchema, await auth.post<unknown>('', { body: { transaction: verifiedXdr }, signal /* never retried: it is a write */ }), { method: 'POST', path: 'WEB_AUTH_ENDPOINT' });
    } catch (e) {
      if (e instanceof ApiError && (e.context.status === 400 || e.context.status === 401 || e.context.status === 403)) {
        throw new AuthError('rejected_by_anchor', 'The anchor rejected the signed challenge', { cause: e, context: { status: e.context.status } });
      }
      throw e;
    }
    const expiresAt = readTokenClaims(tokenRes.token, account, now());
    return new Session({ anchorId, homeDomain, network: config.network, account, expiresAt, token: tokenRes.token, now });
  }

  /** SEP-45 for a contract account: validate the anchor's challenge, have the wallet sign ONE entry, re-validate, exchange for a token. */
  private async authenticateContract(anchorId: string, account: string, wallet: ContractWalletAdapter, signal: AbortSignal): Promise<Session> {
    const { config, now } = this.ctx;
    const resolved = await this.directory.resolve(anchorId, signal);
    const homeDomain = resolved.anchor.homeDomain;
    const endpoint = resolved.webAuthForContractsEndpoint, signingKey = resolved.signingKey, contractId = resolved.webAuthContractId;
    if (!endpoint || !signingKey || !contractId) throw new AuthError('anchor_misconfigured', 'This anchor does not support contract-account (SEP-45) login: its stellar.toml has no WEB_AUTH_FOR_CONTRACTS_ENDPOINT / WEB_AUTH_CONTRACT_ID / SIGNING_KEY');
    const auth = this.ctx.httpFor(endpoint.toString());
    const expect: sep45.Sep45Expect = { clientAccount: account, homeDomain, webAuthDomain: endpoint.host, serverSigningKey: signingKey, webAuthContractId: contractId, networkPassphrase: config.networkPassphrase };

    const raw = parseWire(sep45ChallengeSchema, await auth.get<unknown>('', { query: { account, home_domain: homeDomain }, signal }), { method: 'GET', path: 'WEB_AUTH_FOR_CONTRACTS_ENDPOINT' });
    if (raw.network_passphrase !== undefined && raw.network_passphrase !== config.networkPassphrase) {
      throw new NetworkMismatchError(config.network, networkFromPassphrase(raw.network_passphrase) ?? 'an unknown network', { what: 'The anchor\'s challenge' });
    }
    const challenge = sep45.validateChallenge(raw.authorization_entries, expect);
    const mine = challenge.entries[challenge.clientIndex]!;
    // Spec-required chain checks need a Soroban RPC. Never skipped silently: without one, SEP-45 login is refused.
    if (!config.sorobanRpcUrl) throw new InvalidParameterError('SEP-45 login needs `sorobanRpcUrl` in the client options (to check the challenge expiry and simulate its footprint)');
    const rpcHttp = this.ctx.httpFor(config.sorobanRpcUrl);
    let rpcId = 0;
    const call: sep45.SorobanRpc = async (method, params) => {
      const r = await rpcHttp.post<{ result?: unknown; error?: unknown }>('', { body: { jsonrpc: '2.0', id: ++rpcId, method, params }, signal });
      if (!r || r.error || r.result === undefined) throw new AuthError('invalid_challenge', `The Soroban RPC could not answer ${method}`);
      return r.result;
    };
    await sep45.checkExpiry(challenge.entries, call);

    let signedB64: string;
    try {
      signedB64 = await raceAbort(wallet.signAuthEntry(sep45.entryToBase64(mine), { networkPassphrase: config.networkPassphrase, address: account, signal }), signal);
    } catch (e) {
      if (e instanceof NordsternError) throw e;
      throw new WalletRejectedError(undefined, { cause: e });
    }
    if (typeof signedB64 !== 'string') throw new AuthError('tampered_signature', 'The wallet returned an unexpected value');
    const signed = sep45.validateSigned(mine, signedB64, expect);
    const entries = challenge.entries.map((e, i) => (i === challenge.clientIndex ? signed : e));
    await sep45.checkFootprint(entries, expect, call);        // simulated WITH the signature, before anything is posted

    let tokenRes: z.output<typeof tokenSchema>;
    try {
      tokenRes = parseWire(tokenSchema, await auth.post<unknown>('', { body: { authorization_entries: sep45.encodeEntries(entries) }, signal /* never retried: it is a write */ }), { method: 'POST', path: 'WEB_AUTH_FOR_CONTRACTS_ENDPOINT' });
    } catch (e) {
      if (e instanceof ApiError && (e.context.status === 400 || e.context.status === 401 || e.context.status === 403)) {
        throw new AuthError('rejected_by_anchor', 'The anchor rejected the signed challenge', { cause: e, context: { status: e.context.status } });
      }
      throw e;
    }
    const expiresAt = readTokenClaims(tokenRes.token, account, now());
    return new Session({ anchorId, homeDomain, network: config.network, account, expiresAt, token: tokenRes.token, now, authMethod: 'sep45' });
  }
}
