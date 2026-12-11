import { inspect } from 'node:util';
import { Account, Asset, Keypair, Memo, Operation, StrKey, TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  AbortedError, ApiError, AuthError, InvalidParameterError, InvalidResponseError, NetworkMismatchError, Session, SessionExpiredError, TimeoutError, WalletRejectedError,
  classifyAccount,
} from '../src/index.js';
import { parseStellarToml } from '../src/toml.js';
import { mockClient } from './_fixtures.js';
import { HOME, PUBLIC, TESTNET, anchorWorld, craftChallenge, jwt, keypairWallet, type WorldKnobs } from './_sep10.js';

const setup = (k: WorldKnobs = {}, client: Record<string, unknown> = {}) => {
  const world = anchorWorld(k);
  const { ns } = mockClient(world.handler, { now: Date.now, ...client });
  return { world, ns };
};
const reason = async (p: Promise<unknown>) => { const e: any = await p.catch((x) => x); return e instanceof AuthError ? e.reason : e; };

describe('SEP-10 happy path', () => {
  it('authenticates through a full real challenge/response with the anchor verifying our signature', async () => {
    const { ns, world } = setup();
    const w = keypairWallet(Keypair.random());
    const s = await ns.sessions.open({ anchorId: 'acme', wallet: w.wallet });
    expect(s).toBeInstanceOf(Session);
    expect(s).toMatchObject({ anchorId: 'acme', homeDomain: HOME, network: 'testnet', account: w.kp.publicKey(), authMethod: 'sep10' });
    expect(s.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(w.calls.sign).toBe(1);
    expect(world.log).toEqual(['GET agg.example.com/v1/anchors/acme', `GET ${HOME}/.well-known/stellar.toml`, `GET ${HOME}/auth`, `POST ${HOME}/auth`]);
  });
  it('the wallet only ever receives a challenge that passed validation, with our network passphrase', async () => {
    const { ns } = setup();
    let seen: Transaction | undefined;
    const w = keypairWallet(Keypair.random(), { onSign: (xdr) => { seen = TransactionBuilder.fromXDR(xdr, TESTNET) as Transaction; } });
    await ns.sessions.open({ anchorId: 'acme', wallet: w.wallet });
    expect(seen!.operations.map((o: any) => o.name)).toEqual([`${HOME} auth`, 'web_auth_domain']);
  });
});

describe('token handling & isolation', () => {
  it('the bearer token is not serialised, enumerated or printed', async () => {
    const { ns } = setup();
    const s = await ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet });
    const token = s.authorizationFor(`https://${HOME}/sep24/info`).replace('Bearer ', '');
    expect(token.split('.')).toHaveLength(3);
    for (const out of [JSON.stringify(s), inspect(s, { showHidden: true, depth: 5 }), String(Object.keys(s)), Object.getOwnPropertyNames(s).join(), `${JSON.stringify(Object.entries(s))}`]) {
      expect(out).not.toContain(token);
      expect(out).not.toContain(token.split('.')[1]!);
    }
    expect(JSON.parse(JSON.stringify(s))).toMatchObject({ anchorId: 'acme', network: 'testnet' });
    expect(Object.isFrozen(s)).toBe(true);
  });
  it('the token is only released for THIS anchor\'s host (no leaking to other hosts)', async () => {
    const { ns } = setup();
    const s = await ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet });
    expect(s.authorizationFor(`https://${HOME}/sep24/transactions`)).toMatch(/^Bearer /);
    for (const bad of ['https://evil.example.com/x', `https://${HOME}.evil.com/x`, `https://evil.com/${HOME}`, `https://${HOME}:8443/x`, 'not a url']) {
      expect(() => s.authorizationFor(bad), bad).toThrow(InvalidParameterError);
    }
  });
  it('expires (with a safety margin) and then refuses to hand out the token', async () => {
    let t = Date.now();
    const { ns } = setup({}, { now: () => t });
    const s = await ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet });
    expect(s.isExpired).toBe(false);
    t += 3600_000 - 10_000;               // inside the 30s margin
    expect(s.isExpired).toBe(true);
    expect(() => s.authorizationFor(`https://${HOME}/x`)).toThrow(SessionExpiredError);
  });
  it('sessions are isolated per account: different wallets get different tokens, neither can use the other\'s', async () => {
    const { ns } = setup();
    const a = keypairWallet(Keypair.random()), b = keypairWallet(Keypair.random());
    const sa = await ns.sessions.open({ anchorId: 'acme', wallet: a.wallet });
    const sb = await ns.sessions.open({ anchorId: 'acme', wallet: b.wallet });
    expect(sa).not.toBe(sb);
    expect(sa.authorizationFor(`https://${HOME}/x`)).not.toBe(sb.authorizationFor(`https://${HOME}/x`));
    expect(ns.sessions.get({ anchorId: 'acme', account: a.kp.publicKey() })).toBe(sa);
    expect(ns.sessions.get({ anchorId: 'acme', account: b.kp.publicKey() })).toBe(sb);
    expect(ns.sessions.get({ anchorId: 'acme', account: Keypair.random().publicKey() })).toBeUndefined();
    expect(ns.sessions.get({ anchorId: 'other', account: a.kp.publicKey() })).toBeUndefined();
  });
  it('a token for a different network can never be served by a client on another network (cache is per network)', async () => {
    const t = setup();
    const w = keypairWallet(Keypair.random());
    await t.ns.sessions.open({ anchorId: 'acme', wallet: w.wallet });
    const other = mockClient(t.world.handler, { now: Date.now, network: 'mainnet', allowMainnet: true, aggregatorUrl: 'https://agg.example.com' });
    expect(other.ns.sessions.get({ anchorId: 'acme', account: w.kp.publicKey() })).toBeUndefined();
  });
  it('caches while valid, re-authenticates on force or after expiry, and clear() forgets', async () => {
    let t = Date.now();
    const { ns } = setup({}, { now: () => t });
    const w = keypairWallet(Keypair.random());
    const s1 = await ns.sessions.open({ anchorId: 'acme', wallet: w.wallet });
    expect(await ns.sessions.open({ anchorId: 'acme', wallet: w.wallet })).toBe(s1);
    expect(w.calls.sign).toBe(1);
    const s2 = await ns.sessions.open({ anchorId: 'acme', wallet: w.wallet, force: true });
    expect(s2).not.toBe(s1); expect(w.calls.sign).toBe(2);
    ns.sessions.clear({ account: w.kp.publicKey() });
    expect(ns.sessions.get({ anchorId: 'acme', account: w.kp.publicKey() })).toBeUndefined();
    await ns.sessions.open({ anchorId: 'acme', wallet: w.wallet });
    t += 4000_000;
    expect(ns.sessions.get({ anchorId: 'acme', account: w.kp.publicKey() })).toBeUndefined();
  });
  it('rejects tokens that are not for this account, lack expiry, are expired, or are not JWTs', async () => {
    const other = Keypair.random().publicKey();
    const now = Math.floor(Date.now() / 1000);
    for (const claims of [(_a: string) => ({ sub: other, exp: now + 3600 }), (a: string) => ({ sub: a }), (a: string) => ({ sub: a, exp: now - 10 }), (a: string) => ({ sub: a, exp: 'soon' }), () => 'not-a-jwt-at-all-really', (_a: string) => 'aaaaaaaaaa.bbbbbbbbbb.cccccccccc']) {
      const { ns } = setup({ tokenClaims: claims });
      expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet }))).toBe('invalid_token');
    }
  });
  it('accepts a token whose sub carries a memo suffix for the same account', async () => {
    const { ns } = setup({ tokenClaims: (a) => ({ sub: `${a}:123`, exp: Math.floor(Date.now() / 1000) + 3600 }) });
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet })).resolves.toBeInstanceOf(Session);
  });
});

describe('challenge validation — a bad challenge never reaches the wallet', () => {
  const attacks: Array<[string, (server: Keypair, client: string) => string, string]> = [
    ['signed by an impostor, not the anchor', (s, c) => craftChallenge({ server: s, client: c, signWith: Keypair.random() }), 'invalid_challenge'],
    ['not signed at all', (s, c) => craftChallenge({ server: s, client: c, signWith: null }), 'invalid_challenge'],
    ['built for the wrong network (mainnet passphrase)', (s, c) => craftChallenge({ server: s, client: c, passphrase: PUBLIC }), 'invalid_challenge'],
    ['for a different home domain', (s, c) => craftChallenge({ server: s, client: c, homeDomain: 'evil.example.com' }), 'invalid_challenge'],
    ['for a different client account', (s) => craftChallenge({ server: s, client: Keypair.random().publicKey() }), 'invalid_challenge'],
    ['wrong web_auth_domain value', (s, c) => craftChallenge({ server: s, client: c, webAuthValue: 'evil.example.com' }), 'invalid_challenge'],
    ['missing web_auth_domain operation', (s, c) => craftChallenge({ server: s, client: c, webAuthDomain: null }), 'invalid_challenge'],
    ['smuggled extra operation (payment from the client)', (s, c) => craftChallenge({ server: s, client: c, extraOps: [Operation.payment({ destination: s.publicKey(), asset: Asset.native(), amount: '1000', source: c })] }), 'invalid_challenge'],
    ['extra client_domain op (we never asked for one)', (s, c) => craftChallenge({ server: s, client: c, extraOps: [Operation.manageData({ name: 'client_domain', value: 'evil.com', source: Keypair.random().publicKey() })] }), 'invalid_challenge'],
    ['has a memo', (s, c) => craftChallenge({ server: s, client: c, memo: Memo.text('hi') }), 'invalid_challenge'],
    ['non-zero sequence number', (s, c) => craftChallenge({ server: s, client: c, seq: '41' }), 'invalid_challenge'],
    ['already expired', (s, c) => craftChallenge({ server: s, client: c, minTime: Math.floor(Date.now() / 1000) - 1000, maxTime: Math.floor(Date.now() / 1000) - 10 }), 'challenge_expired'],
    ['no expiry at all (maxTime 0)', (s, c) => craftChallenge({ server: s, client: c, minTime: 0, maxTime: 0 }), 'invalid_challenge'],
    ['not valid yet (minTime in the future: replay/clock games)', (s, c) => craftChallenge({ server: s, client: c, minTime: Math.floor(Date.now() / 1000) + 3600, maxTime: Math.floor(Date.now() / 1000) + 3900 }), 'invalid_challenge'],
    ['absurdly long lifetime', (s, c) => craftChallenge({ server: s, client: c, minTime: Math.floor(Date.now() / 1000), maxTime: Math.floor(Date.now() / 1000) + 86_400 }), 'invalid_challenge'],
    ['garbage instead of XDR', () => 'AAAA-not-xdr', 'invalid_challenge'],
  ];
  it.each(attacks)('rejects a challenge that is %s', async (_name, make, expected) => {
    const server = Keypair.random();
    const { ns } = setup({ server, challenge: (acct) => make(server, acct) });
    const w = keypairWallet(Keypair.random());
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: w.wallet }))).toBe(expected);
    expect(w.calls.sign).toBe(0);                       // THE point: nothing was ever put in front of the wallet
  });
  it('a challenge response claiming a different network is refused', async () => {
    const { ns } = setup({ challengeNetworkPassphrase: PUBLIC });
    const w = keypairWallet(Keypair.random());
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: w.wallet })).rejects.toBeInstanceOf(NetworkMismatchError);
    expect(w.calls.sign).toBe(0);
  });
  it('control: the same crafted-challenge helper with valid defaults IS accepted (the attacks fail for the stated reason)', async () => {
    const server = Keypair.random();
    const { ns } = setup({ server, challenge: (acct) => craftChallenge({ server, client: acct }) });
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet })).resolves.toBeInstanceOf(Session);
  });
});

describe('wallet misbehaviour is caught after signing', () => {
  const run = (hooks: Parameters<typeof keypairWallet>[1]) => {
    const { ns, world } = setup();
    const w = keypairWallet(Keypair.random(), hooks);
    return { p: ns.sessions.open({ anchorId: 'acme', wallet: w.wallet }), world, w };
  };
  it('a wallet that signs a DIFFERENT transaction is refused and nothing is sent to the anchor', async () => {
    const { p, world } = run({ transform: (_s, _o, pass) => {
      const evil = new TransactionBuilder(new Account(Keypair.random().publicKey(), '0'), { fee: '100', networkPassphrase: pass, timebounds: { minTime: 0, maxTime: 0 } })
        .addOperation(Operation.bumpSequence({ bumpTo: '1' })).build();
      return evil.toXDR();
    } });
    expect(await reason(p)).toBe('tampered_signature');
    expect(world.log.some((l) => l.startsWith('POST'))).toBe(false);
  });
  it('a wallet that drops the anchor\'s signature is refused', async () => {
    const { p, world } = run({ transform: (signed, _o, pass) => {
      const tx = TransactionBuilder.fromXDR(signed, pass) as Transaction;
      (tx as any)._signatures = (tx.signatures as any[]).slice(1);   // keep only the client signature
      return tx.toXDR();
    } });
    expect(await reason(p)).toBe('tampered_signature');
    expect(world.log.some((l) => l.startsWith('POST'))).toBe(false);
  });
  it('a wallet that returns the challenge unsigned by the client, or garbage, is refused', async () => {
    expect(await reason(run({ transform: (_s, original) => original }).p)).toBe('tampered_signature');
    expect(await reason(run({ transform: () => 'garbage' }).p)).toBe('tampered_signature');
  });
  it('a wallet that signs with a different key than its own account is refused', async () => {
    const stranger = Keypair.random();
    expect(await reason(run({ transform: (_s, original, pass) => { const tx = TransactionBuilder.fromXDR(original, pass) as Transaction; tx.sign(stranger); return tx.toXDR(); } }).p)).toBe('tampered_signature');
  });
  it('a declining / failing wallet → WalletRejectedError, nothing sent', async () => {
    const { p, world } = run({ reject: true });
    await expect(p).rejects.toBeInstanceOf(WalletRejectedError);
    expect(world.log.some((l) => l.startsWith('POST'))).toBe(false);
  });
});

describe('anchor-side problems', () => {
  const w = () => keypairWallet(Keypair.random()).wallet;
  it('stellar.toml on another network → NetworkMismatchError (names the real network)', async () => {
    const e: any = await setup({ tomlPassphrase: PUBLIC }).ns.sessions.open({ anchorId: 'acme', wallet: w() }).catch((x) => x);
    expect(e).toBeInstanceOf(NetworkMismatchError);
    expect(e).toMatchObject({ expected: 'testnet', actual: 'mainnet' });
  });
  it('misconfigured anchors are refused: no signing key, auth endpoint on another host, insecure endpoint', async () => {
    expect(await reason(setup({ omitSigningKey: true }).ns.sessions.open({ anchorId: 'acme', wallet: w() }))).toBe('anchor_misconfigured');
    expect(await reason(setup({ webAuthEndpoint: 'https://evil.example.com/auth' }).ns.sessions.open({ anchorId: 'acme', wallet: w() }))).toBe('anchor_misconfigured');
    expect(await reason(setup({ webAuthEndpoint: `http://${HOME}/auth` }).ns.sessions.open({ anchorId: 'acme', wallet: w() }))).toBe('anchor_misconfigured');
  });
  it('the anchor rejecting our signed challenge → AuthError(rejected_by_anchor); 5xx stays a typed API error', async () => {
    for (const status of [400, 401, 403]) expect(await reason(setup({ postStatus: status }).ns.sessions.open({ anchorId: 'acme', wallet: w() }))).toBe('rejected_by_anchor');
    const e = await setup({ postStatus: 500 }).ns.sessions.open({ anchorId: 'acme', wallet: w() }).catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
  });
  it('an unknown anchor id fails before touching any anchor endpoint', async () => {
    const { ns, world } = setup();
    await expect(ns.sessions.open({ anchorId: 'nope', wallet: w() })).rejects.toThrow();
    expect(world.log.every((l) => l.includes('agg.example.com'))).toBe(true);
  });
  it('a non-JSON challenge body is an InvalidResponseError', async () => {
    const world = anchorWorld();
    const { ns } = mockClient(async (u, i) => (u.pathname === '/auth' && i.method === 'GET' ? new Response('<html>', { status: 200 }) : world.handler(u, i)), { now: Date.now });
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: w() })).rejects.toBeInstanceOf(InvalidResponseError);
  });
});

describe('account types (SEP-45 / Passkey readiness without implementing them)', () => {
  const walletFor = (address: string) => ({ getPublicKey: async () => address, signTransaction: vi.fn() });
  it('classifies accounts', () => {
    expect(classifyAccount(Keypair.random().publicKey())).toBe('classic');
    expect(classifyAccount(StrKey.encodeContract(Buffer.alloc(32, 7)))).toBe('contract');
    expect(classifyAccount(StrKey.encodeMed25519PublicKey(Buffer.alloc(40, 1)))).toBe('muxed');
    expect(classifyAccount('nonsense')).toBe('invalid');
  });
  it('contract accounts get an explicit "needs SEP-45" error; others are rejected; the wallet is never asked to sign', async () => {
    const { ns } = setup();
    const c = walletFor(StrKey.encodeContract(Buffer.alloc(32, 7)));
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: c as any })).rejects.toThrow(/SEP-45/);
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: walletFor('GNOPE') as any })).rejects.toBeInstanceOf(InvalidParameterError);
    expect(c.signTransaction).not.toHaveBeenCalled();
  });
  it('the toml reader keeps the SEP-45 fields for later without acting on them', () => {
    const t = parseStellarToml('WEB_AUTH_FOR_CONTRACTS_ENDPOINT="https://a/sep45/auth"\nWEB_AUTH_CONTRACT_ID="CABC"\n');
    expect(t).toMatchObject({ webAuthForContractsEndpoint: 'https://a/sep45/auth', webAuthContractId: 'CABC' });
  });
});

describe('cancellation and timeouts throughout authentication', () => {
  it('abort while the wallet is signing → AbortedError promptly, and the wallet prompt is abandoned', async () => {
    const { ns } = setup();
    const w = keypairWallet(Keypair.random(), { hang: true });
    const ac = new AbortController();
    const p = ns.sessions.open({ anchorId: 'acme', wallet: w.wallet, signal: ac.signal });
    await vi.waitFor(() => expect(w.calls.sign).toBe(1));
    ac.abort();
    await expect(p).rejects.toBeInstanceOf(AbortedError);
    await vi.waitFor(() => expect(w.calls.signals[0]!.aborted).toBe(true));   // the adapter was told to stop too
  });
  it('an already-aborted signal does nothing at all', async () => {
    const { ns, world } = setup();
    const ac = new AbortController(); ac.abort();
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet, signal: ac.signal })).rejects.toBeInstanceOf(AbortedError);
    expect(world.log).toEqual([]);
  });
  it('abort during an HTTP step (stellar.toml hanging) → AbortedError', async () => {
    const { ns } = setup({ hang: { toml: true } });
    const ac = new AbortController();
    const p = ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet, signal: ac.signal });
    setTimeout(() => ac.abort(), 20);
    await expect(p).rejects.toBeInstanceOf(AbortedError);
  });
  it('HTTP timeouts apply to every authentication request', async () => {
    for (const hang of [{ toml: true }, { challenge: true }]) {
      const { ns } = setup({ hang }, { timeoutMs: 30 });
      await expect(ns.sessions.open({ anchorId: 'acme', wallet: keypairWallet(Keypair.random()).wallet })).rejects.toBeInstanceOf(TimeoutError);
    }
  });
  it('a wallet that never answers is abandoned when the challenge is about to expire', async () => {
    const server = Keypair.random();
    const nowSec = Math.floor(Date.now() / 1000);
    const { ns } = setup({ server, challenge: (a) => craftChallenge({ server, client: a, minTime: nowSec - 1, maxTime: nowSec + 6 }) });   // ~1s of usable time after the 5s margin
    const w = keypairWallet(Keypair.random(), { hang: true });
    const started = Date.now();
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: w.wallet }))).toBe('challenge_expired');
    expect(Date.now() - started).toBeLessThan(3000);
  }, 10_000);
  it('concurrent opens share ONE wallet prompt; one caller cancelling does not cancel the other', async () => {
    const { ns } = setup();
    const w = keypairWallet(Keypair.random());
    const a = new AbortController();
    const first = ns.sessions.open({ anchorId: 'acme', wallet: w.wallet, signal: a.signal });
    const second = ns.sessions.open({ anchorId: 'acme', wallet: w.wallet });
    a.abort();
    await expect(first).rejects.toBeInstanceOf(AbortedError);
    const s = await second;
    expect(s.account).toBe(w.kp.publicKey());
    expect(w.calls.sign).toBe(1);
  });
  it('when EVERY waiter cancels, the prompt is abandoned and a later open starts fresh', async () => {
    const { ns } = setup();
    const hung = keypairWallet(Keypair.random(), { hang: true });
    const a = new AbortController(), b = new AbortController();
    const p1 = ns.sessions.open({ anchorId: 'acme', wallet: hung.wallet, signal: a.signal });
    const p2 = ns.sessions.open({ anchorId: 'acme', wallet: hung.wallet, signal: b.signal });
    await vi.waitFor(() => expect(hung.calls.sign).toBe(1));
    a.abort(); b.abort();
    await expect(p1).rejects.toBeInstanceOf(AbortedError);
    await expect(p2).rejects.toBeInstanceOf(AbortedError);
    await vi.waitFor(() => expect(hung.calls.signals[0]!.aborted).toBe(true));
    const fresh = keypairWallet(hung.kp);                      // same account, cooperative wallet
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: fresh.wallet })).resolves.toBeInstanceOf(Session);
    expect(fresh.calls.sign).toBe(1);
  });
});

describe('stellar.toml reader', () => {
  it('reads only top-level string keys, first occurrence wins, ignores tables/arrays/comments/junk', () => {
    const t = parseStellarToml(`# comment\nVERSION="2.0.0"\nNETWORK_PASSPHRASE = "Test SDF Network ; September 2015"  # trailing\nSIGNING_KEY='GABC'\nSIGNING_KEY="GOVERRIDE"\nACCOUNTS=["G1","G2"]\nWEB_AUTH_ENDPOINT="https://x/auth"\n[DOCUMENTATION]\nWEB_AUTH_ENDPOINT="https://evil/auth"\n[[CURRENCIES]]\nSIGNING_KEY="GEVIL"\n`);
    expect(t).toEqual({ networkPassphrase: 'Test SDF Network ; September 2015', signingKey: 'GABC', webAuthEndpoint: 'https://x/auth' });
  });
  it('tolerates garbage', () => {
    expect(parseStellarToml('\u0000\u0001 ===\n"=\n')).toEqual({});
    expect(parseStellarToml('')).toEqual({});
  });
});
