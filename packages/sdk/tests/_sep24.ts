import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { vi } from 'vitest';
import { Nordstern, type Session, type WalletAdapter } from '../src/index.js';
import { stellarAsset } from '../src/index.js';
import { ISSUER, json } from './_fixtures.js';
import { HOME, TESTNET, anchorWorld, craftChallenge, keypairWallet } from './_sep10.js';

export const HORIZON_HOST = 'horizon-testnet.stellar.org';
export const USDC = stellarAsset('USDC', ISSUER);
export const ANCHOR_ACCOUNT = Keypair.random().publicKey();
export const INTERACTIVE_URL = `https://${HOME}/sep24/interactive?transaction_id=tx1&token=abc`;

export interface AcctState { sequence: string; subentry_count: number; native: string; usdc?: string; authorized?: boolean }
export const acct = (a: AcctState) => ({
  sequence: a.sequence, subentry_count: a.subentry_count,
  balances: [
    ...(a.usdc !== undefined ? [{ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ISSUER, balance: a.usdc, selling_liabilities: '0.0000000', ...(a.authorized === false ? { is_authorized: false } : {}) }] : []),
    { asset_type: 'native', balance: a.native, selling_liabilities: '0.0000000' },
  ],
});

export type SubmitMode = 'ok' | 'drop' | 'drop_applied' | 'http504' | 'http504_applied' | { reject: { tx?: string; ops?: string[] } } | 'bad_seq_applied' | 'onchain_fail' | 'hang' | 'drop_applied_failed';

export interface Chain {
  passphrase: string;
  accounts: Map<string, ReturnType<typeof acct>>;
  applied: Map<string, { successful: boolean; ledger: number }>;
  submits: string[];                       // hashes submitted
  lookups: number;
  submitMode: SubmitMode;
  lookupFailures: number;                  // next N lookups answer 503
  ledger: number;
}

/** In-process Horizon. `drop*` simulate a lost response (optionally AFTER the network applied the tx). */
export function horizonHandler(c: Chain) {
  return async (url: URL, init: RequestInit): Promise<Response | undefined> => {
    if (url.host !== HORIZON_HOST) return undefined;
    const missing = () => json(404, { type: 'x', title: 'Resource Missing', status: 404 });
    if (url.pathname === '/' && init.method === 'GET') return json(200, { network_passphrase: c.passphrase });
    const a = /^\/accounts\/(G[A-Z2-7]{55})$/.exec(url.pathname);
    if (a && init.method === 'GET') { const x = c.accounts.get(a[1]!); return x ? json(200, x) : missing(); }
    const t = /^\/transactions\/([0-9a-f]{64})$/.exec(url.pathname);
    if (t && init.method === 'GET') {
      c.lookups++;
      if (c.lookupFailures > 0) { c.lookupFailures--; return json(503, { title: 'Service Unavailable' }); }
      const f = c.applied.get(t[1]!); return f ? json(200, { hash: t[1], successful: f.successful, ledger: f.ledger }) : missing();
    }
    if (url.pathname === '/transactions' && init.method === 'POST') {
      const xdr = new URLSearchParams(init.body as string).get('tx')!;
      const hash = TransactionBuilder.fromXDR(xdr, TESTNET).hash().toString('hex');
      c.submits.push(hash);
      const apply = (successful = true) => { c.applied.set(hash, { successful, ledger: ++c.ledger }); return c.applied.get(hash)!; };
      const m = c.submitMode;
      if (m === 'ok') { const f = apply(); return json(200, { hash, successful: true, ledger: f.ledger }); }
      if (m === 'drop') throw new TypeError('socket hang up');
      if (m === 'hang') return new Promise<Response>((_r, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
      if (m === 'drop_applied_failed') { apply(false); throw new TypeError('socket hang up'); }
      if (m === 'drop_applied') { apply(); throw new TypeError('socket hang up'); }
      if (m === 'http504') return json(504, { title: 'Timeout', status: 504 });
      if (m === 'http504_applied') { apply(); return json(504, { title: 'Timeout', status: 504 }); }
      if (m === 'bad_seq_applied') { apply(); return json(400, { title: 'Transaction Failed', extras: { result_codes: { transaction: 'tx_bad_seq' } } }); }
      if (m === 'onchain_fail') { apply(false); return json(400, { title: 'Transaction Failed', extras: { result_codes: { transaction: 'tx_failed', operations: ['op_underfunded'] } } }); }
      return json(400, { title: 'Transaction Failed', extras: { result_codes: { transaction: m.reject.tx ?? 'tx_failed', operations: m.reject.ops } } });
    }
    return json(404, { title: 'Resource Missing' });
  };
}

export interface SepKnobs { /** Also fake Date.now (stellar-sdk reads the real clock): needed when the test advances time by minutes. Caller must vi.useRealTimers(). */ fakeDate?: boolean; sleep?: (ms: number) => Promise<void>; faults?: string[]; maxRetries?: number; tx?: Record<string, unknown>; interactiveUrl?: string; interactiveId?: string; startStatus?: number; txOverrides?: Array<Record<string, unknown>>; txForId?: string }

export function withdrawalTx(o: Record<string, unknown> = {}) {
  return {
    id: 'tx1', kind: 'withdrawal', status: 'pending_user_transfer_start', started_at: new Date().toISOString(),
    amount_in: '10.0000000', withdraw_anchor_account: ANCHOR_ACCOUNT, withdraw_memo: '12345', withdraw_memo_type: 'id', ...o,
  };
}

export function depositTx(o: Record<string, unknown> = {}) {
  return { id: 'tx1', kind: 'deposit', status: 'pending_user_transfer_start', started_at: new Date().toISOString(), ...o };
}

/** Whole world: aggregator + anchor (toml, SEP-10, SEP-24 transfer server) + Horizon, with a controllable clock. */
export async function sepWorld(k: SepKnobs = {}) {
  const user = Keypair.random();
  const clock = { t: Date.now(), sleeps: [] as number[] };
  if (k.fakeDate) { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(clock.t); }
  const chain: Chain = {
    passphrase: TESTNET, accounts: new Map(), applied: new Map(), submits: [], lookups: 0, submitMode: 'ok', lookupFailures: 0, ledger: 1000,
  };
  chain.accounts.set(user.publicKey(), acct({ sequence: '500', subentry_count: 1, native: '10.0000000', usdc: '100.0000000' }));
  chain.accounts.set(ANCHOR_ACCOUNT, acct({ sequence: '9', subentry_count: 1, native: '10.0000000', usdc: '0.0000000' }));

  // Challenges are issued against the SAME controllable clock the client uses, so a "restart" after a long wait still authenticates.
  const server = Keypair.random();
  const base = anchorWorld({
    server, tomlExtra: `TRANSFER_SERVER_SEP0024="https://${HOME}/sep24"\n`,
    challenge: (account) => { const t = Math.floor(clock.t / 1000); return craftChallenge({ server, client: account, minTime: t - 1, maxTime: t + 300 }); },
  });
  const state = { faults: [...(k.faults ?? [])], tx: k.tx ?? withdrawalTx(), seq: [...(k.txOverrides ?? [])], log: [] as string[], authHeaders: [] as Array<string | undefined>, startBodies: [] as any[], txFetches: 0, served: 0, interactiveUrl: k.interactiveUrl ?? INTERACTIVE_URL };
  const horizon = horizonHandler(chain);
  const handler = async (url: URL, init: RequestInit): Promise<Response> => {
    state.log.push(`${init.method} ${url.host}${url.pathname}`);
    const h = await horizon(url, init); if (h) return h;
    const headers = init.headers as Record<string, string> | undefined;
    if (url.host === HOME && url.pathname.startsWith('/sep24/')) {
      state.authHeaders.push(headers?.Authorization);
      if (url.pathname.endsWith('/interactive') && init.method === 'POST') {
        state.startBodies.push(JSON.parse(init.body as string));
        if (k.startStatus) return json(k.startStatus, { error: 'boom' });
        return json(200, { type: 'interactive_customer_info_needed', url: state.interactiveUrl, id: k.interactiveId ?? 'tx1' });
      }
      if (url.pathname === '/sep24/transaction' && init.method === 'GET') {
        state.txFetches++;
        const f = state.faults.shift();
        if (f === '503' || f === '500') return json(Number(f), { error: 'down' });
        if (f?.startsWith('429:')) return json(429, { error: 'slow down' }, { 'retry-after': f.slice(4) });
        if (f === '401') return json(401, { error: 'bad token' });
        if (f === '404') return json(404, { error: 'no such transaction' });
        if (f === 'garbage') return new Response('<html>oops</html>', { status: 200 });
        if (f === 'network') throw new TypeError('connection reset');
        if (f === 'hang') return new Promise<Response>((_r, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
        // The first successful read shows the base state; later reads walk through the queued transitions.
        const next = state.served++ > 0 ? state.seq.shift() : undefined;
        const tx = { ...(state.tx as object), ...(next ?? {}) } as Record<string, unknown>;
        if (next) state.tx = tx;
        return json(200, { transaction: k.txForId ? { ...tx, id: k.txForId } : tx });
      }
    }
    return base.handler(url, init);
  };
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fetchImpl = (async (u: string, init: RequestInit) => { const url = new URL(u); calls.push({ url, init }); return handler(url, init); }) as unknown as typeof fetch;
  const make = () => new Nordstern({
    aggregatorUrl: 'https://agg.example.com', fetch: fetchImpl, now: () => clock.t, maxRetries: k.maxRetries ?? 0,
    sleep: k.sleep ?? (async (ms) => { clock.sleeps.push(ms); clock.t += ms; if (k.fakeDate) vi.setSystemTime(clock.t); }),
  });
  const ns = make();
  const w = keypairWallet(user);
  const session: Session = await ns.sessions.open({ anchorId: 'acme', wallet: w.wallet });
  w.calls.sign = 0;   // the SEP-10 signature above is not a payment: count only what happens from here
  /** A brand-new client instance (as after an app restart): no memory of anything the first one did. */
  const restart = async () => { const ns2 = make(); return { ns: ns2, session: await ns2.sessions.open({ anchorId: 'acme', wallet: w.wallet }) }; };
  return { ns, user, w, wallet: w.wallet as WalletAdapter, session, chain, clock, state, calls, base, restart };
}
export const submitsOnly = (chain: Chain) => chain.submits.length;
