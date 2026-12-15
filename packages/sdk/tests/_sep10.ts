import { Account, Keypair, Memo, Networks, Operation, TransactionBuilder, WebAuth, type Transaction } from '@stellar/stellar-sdk';
import { randomBytes } from 'node:crypto';
import type { WalletAdapter } from '../src/index.js';
import { ISSUER, json, wireAnchor } from './_fixtures.js';

export const HOME = 'acme.anchors.example.com';
export const TESTNET = Networks.TESTNET;
export const PUBLIC = Networks.PUBLIC;
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const jwt = (claims: Record<string, unknown>) => `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u(claims)}.c2lnbmF0dXJl`;

export interface CraftOpts {
  server: Keypair; client: string; homeDomain?: string; webAuthDomain?: string | null; passphrase?: string;
  minTime?: number; maxTime?: number; extraOps?: any[]; memo?: Memo; seq?: string; signWith?: Keypair | null; authOpName?: string; webAuthValue?: string;
}
/** Hand-craft a (possibly malicious) challenge. Defaults produce a VALID one. */
export function craftChallenge(o: CraftOpts): string {
  const now = Math.floor(Date.now() / 1000);
  const homeDomain = o.homeDomain ?? HOME;
  const b = new TransactionBuilder(new Account(o.server.publicKey(), o.seq ?? '-1'), {
    fee: '100', networkPassphrase: o.passphrase ?? TESTNET, timebounds: { minTime: o.minTime ?? now, maxTime: o.maxTime ?? now + 300 }, ...(o.memo ? { memo: o.memo } : {}),
  });
  b.addOperation(Operation.manageData({ name: o.authOpName ?? `${homeDomain} auth`, value: randomBytes(48).toString('base64'), source: o.client }));
  if (o.webAuthDomain !== null) b.addOperation(Operation.manageData({ name: 'web_auth_domain', value: o.webAuthValue ?? o.webAuthDomain ?? HOME, source: o.server.publicKey() }));
  for (const op of o.extraOps ?? []) b.addOperation(op);
  const tx = b.build();
  if (o.signWith !== null) tx.sign(o.signWith ?? o.server);
  return tx.toXDR();
}

export interface WorldKnobs {
  server?: Keypair;
  tomlPassphrase?: string;
  tomlExtra?: string;
  webAuthEndpoint?: string;
  omitSigningKey?: boolean;
  /** Replace the challenge issued for a given account. */
  challenge?: (account: string) => string;
  challengeNetworkPassphrase?: string;
  tokenClaims?: (account: string) => Record<string, unknown> | string;
  postStatus?: number;
  hang?: { toml?: boolean; challenge?: boolean };
  aggregatorAnchor?: Record<string, unknown>;
}

/** An in-process anchor: aggregator /v1/anchors/:id, stellar.toml, SEP-10 challenge + token endpoints. */
export function anchorWorld(k: WorldKnobs = {}) {
  const server = k.server ?? Keypair.random();
  const log: string[] = [];
  const handler = async (url: URL, init: RequestInit): Promise<Response> => {
    log.push(`${init.method} ${url.host}${url.pathname}`);
    const stall = (signal?: AbortSignal | null) => new Promise<Response>((_r, rej) => signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
    if (url.host === 'agg.example.com' && url.pathname === '/v1/anchors/acme') return json(200, wireAnchor({ id: 'acme', ...k.aggregatorAnchor }));
    if (url.host === HOME && url.pathname === '/.well-known/stellar.toml') {
      if (k.hang?.toml) return stall(init.signal);
      return new Response(`NETWORK_PASSPHRASE="${k.tomlPassphrase ?? TESTNET}"\n${k.omitSigningKey ? '' : `SIGNING_KEY="${server.publicKey()}"\n`}WEB_AUTH_ENDPOINT="${k.webAuthEndpoint ?? `https://${HOME}/auth`}"\n${k.tomlExtra ?? ''}`, { status: 200 });
    }
    if (url.host === HOME && url.pathname === '/auth' && init.method === 'GET') {
      if (k.hang?.challenge) return stall(init.signal);
      const account = url.searchParams.get('account')!;
      if (url.searchParams.get('home_domain') !== HOME) return json(400, { error: 'home_domain mismatch' });
      const transaction = k.challenge ? k.challenge(account) : WebAuth.buildChallengeTx(server, account, HOME, 300, TESTNET, HOME);
      return json(200, { transaction, ...(k.challengeNetworkPassphrase ? { network_passphrase: k.challengeNetworkPassphrase } : {}) });
    }
    if (url.host === HOME && url.pathname === '/auth' && init.method === 'POST') {
      if (k.postStatus) return json(k.postStatus, { error: 'nope' });
      const { transaction } = JSON.parse(init.body as string);
      try {
        const { clientAccountID } = WebAuth.readChallengeTx(transaction, server.publicKey(), TESTNET, HOME, HOME);
        WebAuth.verifyChallengeTxSigners(transaction, server.publicKey(), TESTNET, [clientAccountID], HOME, HOME); // the anchor really verifies
        const now = Math.floor(Date.now() / 1000);
        const claims = k.tokenClaims ? k.tokenClaims(clientAccountID) : { sub: clientAccountID, iss: `https://${HOME}`, iat: now, exp: now + 3600 };
        return json(200, { token: typeof claims === 'string' ? claims : jwt(claims) });
      } catch (e) { return json(400, { error: (e as Error).message }); }
    }
    return json(404, { error: 'no such thing' });
  };
  return { server, handler, log };
}

/** A test wallet backed by a Keypair (test-only: the SDK itself never handles secret keys). */
export function keypairWallet(kp: Keypair, hooks: { onSign?: (xdr: string) => void; transform?: (signedXdr: string, original: string, networkPassphrase: string) => string; reject?: boolean; hang?: boolean } = {}) {
  const calls = { sign: 0, signals: [] as Array<AbortSignal | undefined> };
  const wallet: WalletAdapter = {
    getPublicKey: async () => kp.publicKey(),
    signTransaction: async (xdr, o) => {
      calls.sign++; calls.signals.push(o.signal); hooks.onSign?.(xdr);
      if (hooks.reject) throw new Error('User declined');
      if (hooks.hang) return new Promise<string>(() => {});
      const tx = TransactionBuilder.fromXDR(xdr, o.networkPassphrase) as Transaction;
      tx.sign(kp);
      const signed = tx.toXDR();
      return hooks.transform ? hooks.transform(signed, xdr, o.networkPassphrase) : signed;
    },
  };
  return { wallet, calls, kp };
}
export { ISSUER };
