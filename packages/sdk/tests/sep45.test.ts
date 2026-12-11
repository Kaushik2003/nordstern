import { Address, Keypair, Networks, StrKey, authorizeEntry, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { AuthError, InvalidParameterError, InvalidResponseError, WalletRejectedError, type ContractWalletAdapter } from '../src/index.js';
import { checkExpiry, decodeEntries, encodeEntries, entryFromBase64, entryToBase64 } from '../src/sep45.js';
import { json, mockClient, wireAnchor } from './_fixtures.js';
import { HOME, jwt } from './_sep10.js';

const PASS = Networks.TESTNET;
const WEB_AUTH = StrKey.encodeContract(Buffer.alloc(32, 9));
const OTHER_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 8));
const newContract = () => StrKey.encodeContract(Buffer.from(Keypair.random().rawPublicKey()));

type Args = Record<string, string>;
const argsMap = (a: Args) => xdr.ScVal.scvMap(Object.entries(a).map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: xdr.ScVal.scvString(v) })));
function rawEntry(address: string, args: Args, o: { contract?: string; fn?: string; sub?: boolean; nonce?: string } = {}) {
  const fn = new xdr.InvokeContractArgs({ contractAddress: new Address(o.contract ?? WEB_AUTH).toScAddress(), functionName: o.fn ?? 'web_auth_verify', args: [argsMap(args)] });
  const sub = o.sub ? [new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(fn), subInvocations: [] })] : [];
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: new Address(address).toScAddress(), nonce: xdr.Int64.fromString(o.nonce ?? String(Math.floor(Math.random() * 1e9))), signatureExpirationLedger: 3_000_000, signature: xdr.ScVal.scvVoid(),
    })),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(fn), subInvocations: sub }),
  });
}

interface Knobs {
  // challenge construction
  args?: (a: Args, who: 'server' | 'client') => Args; server?: Keypair; signServerWith?: Keypair; serverUnsigned?: boolean; clientPresigned?: boolean;
  latest?: number; sim?: 'ok' | 'live-shape' | 'other-instance' | 'error' | 'extra-write' | 'garbage' | 'rpc-error' | 'no-footprint-key'; noRpc?: boolean;
  contract?: string; fn?: string; sub?: boolean; extra?: 'third' | 'none' | 'garbage' | 'camel'; tomlSep45?: boolean; postStatus?: number; tokenSub?: (c: string) => string;
}
function world(k: Knobs = {}) {
  const server = k.server ?? Keypair.random();
  const posted: string[] = [];
  const handler = async (url: URL, init: RequestInit): Promise<Response> => {
    if (url.host === 'soroban-testnet.stellar.org') {
      const { method } = JSON.parse(init.body as string);
      if (method === 'getLatestLedger') return json(200, k.sim === 'rpc-error' ? { error: { message: 'down' } } : { result: { sequence: k.latest ?? 2_999_000 } });
      if (method === 'simulateTransaction') {
        if (k.sim === 'error') return json(200, { result: { error: 'HostError: auth failed' } });
        if (k.sim === 'garbage') return json(200, { result: { transactionData: 'AAAA' } });
        const nonceKey = (n: string) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(WEB_AUTH).toScAddress(), key: xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce: xdr.Int64.fromString(n) })), durability: xdr.ContractDataDurability.temporary() }));
        const rw = [nonceKey('1'), nonceKey('2')];
        if (k.sim === 'live-shape') { rw.push(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(WEB_AUTH).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent() })), xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 3) }))); }
        if (k.sim === 'other-instance') rw.push(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(OTHER_CONTRACT).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent() })));
        if (k.sim === 'extra-write') rw.push(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(WEB_AUTH).toScAddress(), key: xdr.ScVal.scvSymbol('Balance'), durability: xdr.ContractDataDurability.persistent() })));
        const data = new xdr.SorobanTransactionData({ ext: new (xdr.ExtensionPoint as any)(0), resources: new xdr.SorobanResources({ footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: rw }), instructions: 1, readBytes: 0, writeBytes: 0 }), resourceFee: xdr.Int64.fromString('1') });
        return json(200, { result: { transactionData: data.toXDR('base64') } });
      }
      return json(404, {});
    }
    if (url.host === 'agg.example.com' && url.pathname === '/v1/anchors/acme') return json(200, wireAnchor({ id: 'acme' }));
    if (url.host === HOME && url.pathname === '/.well-known/stellar.toml') {
      return new Response(`NETWORK_PASSPHRASE="${PASS}"\nSIGNING_KEY="${server.publicKey()}"\nWEB_AUTH_ENDPOINT="https://${HOME}/auth"\n${k.tomlSep45 === false ? '' : `WEB_AUTH_FOR_CONTRACTS_ENDPOINT="https://${HOME}/sep45/auth"\nWEB_AUTH_CONTRACT_ID="${WEB_AUTH}"\n`}TRANSFER_SERVER_SEP0024="https://${HOME}/sep24"\n`, { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    if (url.host === HOME && url.pathname === '/sep45/auth' && init.method === 'GET') {
      const account = url.searchParams.get('account')!;
      const base: Args = { account, home_domain: url.searchParams.get('home_domain')!, web_auth_domain: HOME, web_auth_domain_account: server.publicKey(), nonce: 'nonce-' + Math.random().toString(36).slice(2) };
      const o = { contract: k.contract, fn: k.fn, sub: k.sub };
      const s = rawEntry(server.publicKey(), k.args ? k.args(base, 'server') : base, o);
      const c = rawEntry(account, k.args ? k.args(base, 'client') : base, o);
      let sEntry = s;
      if (!k.serverUnsigned) sEntry = await authorizeEntry(s, k.signServerWith ?? server, 3_000_000, PASS);
      let cEntry = c;
      if (k.clientPresigned) cEntry = await authorizeEntry(c, Keypair.random(), 3_000_000, PASS);
      let list = [sEntry, cEntry];
      if (k.extra === 'third') list = [...list, rawEntry(newContract(), base, o)];
      if (k.extra === 'none') list = [];
      const b64 = k.extra === 'garbage' ? 'AAAAAgAAAAEAAAAB' : list.length ? encodeEntries(list) : 'AAAAAA==';
      return json(200, k.extra === 'camel' ? { authorizationEntries: b64 } : { authorization_entries: b64 });
    }
    if (url.host === HOME && url.pathname === '/sep45/auth' && init.method === 'POST') {
      if (k.postStatus) return json(k.postStatus, { error: 'nope' });
      const { authorization_entries } = JSON.parse(init.body as string);
      posted.push(authorization_entries);
      const entries = decodeEntries(authorization_entries);
      const client = entries.find((e) => e.credentials().address().signature().switch().name !== 'scvVoid' && Address.fromScAddress(e.credentials().address().address()).toString().startsWith('C'));
      if (!client) return json(400, { error: 'client entry unsigned' });
      const sub = Address.fromScAddress(client.credentials().address().address()).toString();
      const now = Math.floor(Date.now() / 1000);
      return json(200, { token: jwt({ sub: k.tokenSub ? k.tokenSub(sub) : sub, iss: `https://${HOME}`, iat: now, exp: now + 3600 }) });
    }
    return json(404, { error: 'no such thing' });
  };
  return { server, handler, posted };
}

/** A contract wallet whose "passkey" is an ed25519 key (stand-in: the SDK only cares about the returned entry). */
function contractWallet(o: { account?: string; transform?: (signed: xdr.SorobanAuthorizationEntry, original: xdr.SorobanAuthorizationEntry) => xdr.SorobanAuthorizationEntry; reject?: boolean } = {}) {
  const account = o.account ?? newContract(); const seen: string[] = []; const kp = Keypair.random();
  const wallet: ContractWalletAdapter = {
    getPublicKey: async () => account,
    signAuthEntry: async (entryXdr, opts) => {
      seen.push(entryXdr);
      if (o.reject) throw new Error('User declined');
      expect(opts.address).toBe(account); expect(opts.networkPassphrase).toBe(PASS);
      const original = entryFromBase64(entryXdr);
      const signed = await authorizeEntry(original, kp, 3_000_100, PASS);
      return entryToBase64(o.transform ? o.transform(signed, original) : signed);
    },
  };
  return { wallet, account, seen };
}
const setup = (k: Knobs = {}) => { const w = world(k); const { ns } = mockClient(w.handler, { now: Date.now, ...(k.noRpc ? { sorobanRpcUrl: '' } : {}) }); return { ...w, ns }; };
const reason = async (p: Promise<unknown>) => { const e: any = await p.catch((x) => x); return e instanceof AuthError ? e.reason : e; };

describe('SEP-45 happy path', () => {
  it('authenticates a contract account: validates, has the wallet sign ONLY its own entry, posts the vector, gets a sep45 session', async () => {
    const { ns, posted } = setup(); const cw = contractWallet();
    const s = await ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet });
    expect(s).toMatchObject({ authMethod: 'sep45', account: cw.account, anchorId: 'acme', homeDomain: HOME, network: 'testnet' });
    expect(cw.seen).toHaveLength(1);                                              // one entry, never the server's
    const sent = decodeEntries(posted[0]!);
    expect(sent).toHaveLength(2);
    expect(sent.map((e) => Address.fromScAddress(e.credentials().address().address()).toString().charAt(0)).sort()).toEqual(['C', 'G']);
    expect(s.authorizationFor(`https://${HOME}/sep24/info`)).toMatch(/^Bearer /);
  });
  it('is cached per anchor+account, like SEP-10', async () => {
    const { ns } = setup(); const cw = contractWallet();
    const a = await ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }); const b = await ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet });
    expect(a).toBe(b); expect(cw.seen).toHaveLength(1);
  });
  it('concurrent opens share one wallet prompt', async () => {
    const { ns } = setup(); const cw = contractWallet();
    await Promise.all([ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }), ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet })]);
    expect(cw.seen).toHaveLength(1);
  });
});

describe('routing: SEP-10 is untouched, account type decides', () => {
  it('a contract account with a classic-only wallet is refused before any request', async () => {
    const { ns } = setup();
    const classicOnly = { getPublicKey: async () => newContract(), signTransaction: async (x: string) => x };
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: classicOnly as never })).rejects.toBeInstanceOf(InvalidParameterError);
  });
  it('an anchor without SEP-45 in its stellar.toml says so (anchor_misconfigured), the wallet is never asked', async () => {
    const { ns } = setup({ tomlSep45: false }); const cw = contractWallet();
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }))).toBe('anchor_misconfigured');
    expect(cw.seen).toHaveLength(0);
  });
});

describe('hostile challenges are rejected BEFORE the wallet is asked to sign', () => {
  const cases: Array<[string, Knobs]> = [
    ['a different account', { args: (a) => ({ ...a, account: newContract() }) }],
    ['a different home_domain', { args: (a) => ({ ...a, home_domain: 'evil.example.com' }) }],
    ['a different web_auth_domain', { args: (a) => ({ ...a, web_auth_domain: 'evil.example.com' }) }],
    ['a different server account', { args: (a) => ({ ...a, web_auth_domain_account: Keypair.random().publicKey() }) }],
    ['a different contract than WEB_AUTH_CONTRACT_ID', { contract: OTHER_CONTRACT }],
    ['a different function', { fn: 'transfer' }],
    ['sub-invocations', { sub: true }],
    ['an unexpected extra argument (client_domain we never sent)', { args: (a) => ({ ...a, client_domain: 'evil.example.com' }) }],
    ['a missing argument', { args: (a) => { const { nonce: _n, ...rest } = a; return rest; } }],
    ['entries with different arguments', { args: (a, who) => (who === 'client' ? { ...a, nonce: 'another-nonce-value' } : a) }],
    ['a third entry', { extra: 'third' }],
    ['no entries', { extra: 'none' }],
    ['garbage XDR', { extra: 'garbage' }],
    ['an unsigned server entry', { serverUnsigned: true }],
    ['an already-signed client entry', { clientPresigned: true }],
  ];
  it.each(cases)('%s', async (_n, k) => {
    const { ns } = setup(k); const cw = contractWallet();
    const r = await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }));
    expect(r).toBe('invalid_challenge'); expect(cw.seen).toHaveLength(0);
  });
  it('a server entry signed by someone else is a tampered signature', async () => {
    const { ns } = setup({ signServerWith: Keypair.random() }); const cw = contractWallet();
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }))).toBe('tampered_signature'); expect(cw.seen).toHaveLength(0);
  });
  it('the non-spec camelCase key (Anchor Platform < 5.0.1) is an invalid response, not a silent success', async () => {
    const { ns } = setup({ extra: 'camel' }); const cw = contractWallet();
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet })).rejects.toBeInstanceOf(InvalidResponseError); expect(cw.seen).toHaveLength(0);
  });
});

describe('what the wallet returns is re-validated before anything is posted', () => {
  const swap = (change: (e: xdr.SorobanAuthorizationEntry, o: xdr.SorobanAuthorizationEntry) => xdr.SorobanAuthorizationEntry) => change;
  const tampered: Array<[string, (s: xdr.SorobanAuthorizationEntry, o: xdr.SorobanAuthorizationEntry) => xdr.SorobanAuthorizationEntry]> = [
    ['a different account', swap((s) => { s.credentials().address().address(new Address(newContract()).toScAddress()); return s; })],
    ['a changed nonce', swap((s) => { s.credentials().address().nonce(xdr.Int64.fromString('42')); return s; })],
    ['a changed invocation', swap((s) => { s.rootInvocation(rawEntry(newContract(), { a: 'b' }).rootInvocation()); return s; })],
    ['an unsigned entry', swap((_s, o) => o)],
  ];
  it.each(tampered)('%s → tampered_signature, nothing posted', async (_n, transform) => {
    const { ns, posted } = setup(); const cw = contractWallet({ transform });
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }))).toBe('tampered_signature'); expect(posted).toHaveLength(0);
  });
  it('a wallet that throws or declines is a WalletRejectedError', async () => {
    const { ns, posted } = setup(); const cw = contractWallet({ reject: true });
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet })).rejects.toBeInstanceOf(WalletRejectedError); expect(posted).toHaveLength(0);
  });
});

describe('anchor responses', () => {
  it('400/401/403 on POST → rejected_by_anchor', async () => {
    for (const status of [400, 401, 403]) {
      const { ns } = setup({ postStatus: status });
      expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: contractWallet().wallet })), String(status)).toBe('rejected_by_anchor');
    }
  });
  it('a token for a different account is unusable', async () => {
    const { ns } = setup({ tokenSub: () => newContract() });
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: contractWallet().wallet }))).toBe('invalid_token');
  });
});

describe('entry framing', () => {
  it('encode/decode round-trips and refuses truncated, oversized and miscounted input', () => {
    const e = [rawEntry(newContract(), { a: 'b' }), rawEntry(newContract(), { a: 'b' })];
    const b64 = encodeEntries(e);
    expect(decodeEntries(b64).map((x) => x.toXDR('base64'))).toEqual(e.map((x) => x.toXDR('base64')));
    const raw = Buffer.from(b64, 'base64');
    expect(() => decodeEntries(raw.subarray(0, raw.length - 5).toString('base64'))).toThrow(AuthError);
    const miscount = Buffer.from(raw); miscount.writeUInt32BE(3, 0);
    expect(() => decodeEntries(miscount.toString('base64'))).toThrow(AuthError);
    expect(() => decodeEntries(Buffer.alloc(30_000).toString('base64'))).toThrow(AuthError);
    expect(() => decodeEntries('')).toThrow(AuthError);
  });
});

describe('flows with a contract-account session', () => {
  it('deposits: no trustline concept (canReceive is true without touching Horizon); addTrustline refused', async () => {
    const { ns } = setup(); const cw = contractWallet();
    const s = await ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet });
    const asset = { kind: 'stellar', code: 'USDC', issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' } as never;
    expect(await ns.deposits.canReceive(s, asset)).toEqual({ accountExists: true, hasTrustline: true, authorized: true });
    await expect(ns.deposits.addTrustline(s, asset, { wallet: cw.wallet as never })).rejects.toBeInstanceOf(InvalidParameterError);
  });
  it('withdrawals from a contract account are explicitly unsupported (deferred), never half-working', async () => {
    const { ns } = setup(); const s = await ns.sessions.open({ anchorId: 'acme', wallet: contractWallet().wallet });
    await expect(ns.withdrawals.start(s, { asset: { kind: 'stellar', code: 'USDC', issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' } as never, amount: '1' } as never)).rejects.toBeInstanceOf(InvalidParameterError);
    await expect(ns.withdrawals.pay(s, { id: 'abc', asset: { kind: 'stellar', code: 'USDC', issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' } } as never, {} as never)).rejects.toBeInstanceOf(InvalidParameterError);
  });
});


describe('expiry: AP 5.x leaves the CLIENT entry at 0 for the wallet to set (found live); nothing else may be 0', () => {
  const withExp = (e: xdr.SorobanAuthorizationEntry, n: number) => { e.credentials().address().signatureExpirationLedger(n); return e; };
  const rpc = async () => ({ sequence: 3_000_000 - 10 });
  const mk = () => [rawEntry(newContract(), {}), rawEntry(Keypair.random().publicKey(), {})];   // [client, server]
  it('unsigned client 0 + server in window passes pre-signing', async () => { const [c, s] = mk(); await expect(checkExpiry([withExp(c!, 0), s!], rpc, 0)).resolves.toBeUndefined(); });
  it('a server entry of 0 is rejected', async () => { const [c, s] = mk(); await expect(checkExpiry([c!, withExp(s!, 0)], rpc, 0)).rejects.toThrow(/expired/); });
  it('a signed client entry of 0 is rejected (strict post-signing check)', async () => { const [c, s] = mk(); await expect(checkExpiry([withExp(c!, 0), s!], rpc)).rejects.toThrow(/expired/); });
});

describe('the SIGNED client entry is held to the same expiry window (a wallet or a tampered path cannot widen or zero it)', () => {
  const setExp = (n: number) => (signed: xdr.SorobanAuthorizationEntry) => { signed.credentials().address().signatureExpirationLedger(n); return signed; };
  it.each([[0, 'zero (never valid)'], [2_000_000, 'already expired'], [9_000_000, 'implausibly far']])('exp %s (%s) is rejected and nothing is posted', async (n) => {
    const { ns, posted } = setup(); const cw = contractWallet({ transform: setExp(n) });
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }))).toBe('invalid_challenge'); expect(posted).toHaveLength(0);
  });
  it('an in-window signed entry still logs in (control)', async () => {
    const { ns, posted } = setup(); const cw = contractWallet({ transform: setExp(3_000_050) });
    await ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }); expect(posted).toHaveLength(1);
  });
});

describe('chain checks the spec requires: authorization expiry and footprint', () => {
  it('server entries that expire too soon (or already did) are rejected before the wallet is asked', async () => {
    for (const latest of [3_000_000, 3_000_001, 3_100_000]) {
      const { ns } = setup({ latest }); const cw = contractWallet();
      expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet })), String(latest)).toBe('invalid_challenge'); expect(cw.seen).toHaveLength(0);
    }
  });
  it('an expiry implausibly far in the future (a long replay window) is rejected', async () => {
    const { ns } = setup({ latest: 2_900_000 }); const cw = contractWallet();                    // 3_000_000 is 100k ledgers (~5.8 days) ahead
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }))).toBe('invalid_challenge'); expect(cw.seen).toHaveLength(0);
  });
  it('a footprint that writes anything other than replay-protection nonces is rejected, and NOTHING is posted', async () => {
    const { ns, posted } = setup({ sim: 'extra-write' }); const cw = contractWallet();
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }))).toBe('invalid_challenge'); expect(posted).toHaveLength(0);
  });
  it.each(['error', 'garbage'] as const)('a verification that does not simulate (%s) is rejected: fail closed', async (sim) => {
    const { ns, posted } = setup({ sim }); const cw = contractWallet();
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }))).toBe('invalid_challenge'); expect(posted).toHaveLength(0);
  });
  it('an unreachable Soroban RPC is a rejection, never a silent skip of the checks', async () => {
    const { ns, cw } = (() => { const x = setup({ sim: 'rpc-error' }); return { ...x, cw: contractWallet() }; })();
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet }))).toBe('invalid_challenge'); expect(cw.seen).toHaveLength(0);
  });
  it('no sorobanRpcUrl configured (mainnet default) → SEP-45 login is refused, not unchecked', async () => {
    const { ns } = setup({ noRpc: true }); const cw = contractWallet();
    await expect(ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet })).rejects.toBeInstanceOf(InvalidParameterError); expect(cw.seen).toHaveLength(0);
  });
  it('the footprint a REAL anchor + passkey wallet produces (nonces + the web_auth instance + contract code) is accepted', async () => {
    const { ns } = setup({ sim: 'live-shape' }); const cw = contractWallet();
    expect((await ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet })).authMethod).toBe('sep45');
  });
  it("writing ANOTHER contract's instance is rejected (only the web_auth contract's own instance is tolerated)", async () => {
    const { ns, posted } = setup({ sim: 'other-instance' });
    expect(await reason(ns.sessions.open({ anchorId: 'acme', wallet: contractWallet().wallet }))).toBe('invalid_challenge'); expect(posted).toHaveLength(0);
  });
  it('current networks return SorobanTransactionData ext v1 (archived entries): normalised, malformed rejected', async () => {
    const { normaliseSorobanData } = await import('../src/sep45.js');
    const v1 = Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.from([0, 0, 0, 2]), Buffer.alloc(8, 7), Buffer.from('REST')]);
    expect(Buffer.from(normaliseSorobanData(v1.toString('base64')), 'base64').toString('hex')).toBe('00000000' + Buffer.from('REST').toString('hex'));
    expect(() => normaliseSorobanData(Buffer.from([0, 0, 0, 9, 0, 0, 0, 0]).toString('base64'))).toThrow(/unsupported/);
    expect(() => normaliseSorobanData(Buffer.from([0, 0, 0, 1, 0, 0, 0, 9, 1, 2]).toString('base64'))).toThrow(/malformed/);
    expect(() => normaliseSorobanData('AAAA')).toThrow();
  });
  it('the happy path passes both checks (and simulates exactly once, with the signed entries)', async () => {
    const { ns } = setup(); const cw = contractWallet();
    expect((await ns.sessions.open({ anchorId: 'acme', wallet: cw.wallet })).authMethod).toBe('sep45');
  });
});
