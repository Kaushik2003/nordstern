import { Buffer } from 'buffer';   // explicit: browsers have no Buffer global (bundlers resolve the npm `buffer` package)
import { Account, Address, Keypair, Operation, StrKey, TransactionBuilder, hash, xdr } from '@stellar/stellar-sdk';
import { AuthError } from './errors.js';

// ─── SEP-45 (web authentication for CONTRACT accounts) ───────────────────────────────────────────────
// SEP-10 serves G/M accounts and is untouched. For C… accounts the anchor returns Soroban AUTHORIZATION ENTRIES for
// its `web_auth_verify` contract; the wallet signs the entry addressed to the client account; the anchor simulates the
// result and issues a JWT whose `sub` is the C address. Everything the anchor sends is untrusted: nothing is signed or
// posted unless it passes `validateChallenge`, and what the wallet returns is re-validated before it is posted.
// Implemented with the public `xdr` API of the SDK major this package already uses (no SDK upgrade, no private APIs).

/** Everything the client asked for / expects; the challenge must match it exactly. */
export interface Sep45Expect {
  clientAccount: string;       // the C… address
  homeDomain: string;
  webAuthDomain: string;       // host of WEB_AUTH_FOR_CONTRACTS_ENDPOINT
  serverSigningKey: string;    // SIGNING_KEY (G…): the server's web_auth_domain_account
  webAuthContractId: string;   // WEB_AUTH_CONTRACT_ID from the anchor's stellar.toml
  networkPassphrase: string;
}

const MAX_ENTRIES = 3;                                  // server, client, (client-domain)
const ARG_KEYS_REQUIRED = ['account', 'home_domain', 'web_auth_domain', 'web_auth_domain_account', 'nonce'] as const;

// A fixed, valid HostFunction used only as a framing prefix to (de)serialise an `SorobanAuthorizationEntry[]` with
// the SDK's public InvokeHostFunctionOp codec (the SDK exposes no standalone array type).
const FRAME_FN = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
  contractAddress: new Address(StrKey.encodeContract(Buffer.alloc(32, 7))).toScAddress(), functionName: 'f', args: [],
}));
const FRAME_PREFIX_LEN = new xdr.InvokeHostFunctionOp({ hostFunction: FRAME_FN, auth: [] }).toXDR().length - 4;

const bad = (m: string, cause?: unknown) => new AuthError('invalid_challenge', `The anchor's SEP-45 challenge was rejected: ${m}`, cause === undefined ? {} : { cause });

/** base64 `SorobanAuthorizationEntries` → entries. Throws on anything malformed, truncated or oversized. */
export function decodeEntries(b64: string): xdr.SorobanAuthorizationEntry[] {
  let raw: Buffer;
  try { raw = Buffer.from(b64, 'base64'); } catch (c) { throw bad('not base64', c); }
  if (raw.length < 4 || raw.length > 20_000) throw bad('unreasonable size');
  const n = raw.readUInt32BE(0);
  if (n < 1 || n > MAX_ENTRIES) throw bad(`expected 1 to ${MAX_ENTRIES} entries, got ${n}`);
  try {
    const op = xdr.InvokeHostFunctionOp.fromXDR(Buffer.concat([new xdr.InvokeHostFunctionOp({ hostFunction: FRAME_FN, auth: [] }).toXDR().subarray(0, FRAME_PREFIX_LEN), raw]));
    const auth = op.auth();
    if (auth.length !== n) throw new Error('count mismatch');
    return auth;
  } catch (c) { throw bad('malformed authorization entries', c); }
}

/** entries → base64 `SorobanAuthorizationEntries` (inverse of decodeEntries). */
export function encodeEntries(entries: xdr.SorobanAuthorizationEntry[]): string {
  return new xdr.InvokeHostFunctionOp({ hostFunction: FRAME_FN, auth: entries }).toXDR().subarray(FRAME_PREFIX_LEN).toString('base64');
}
export const entryToBase64 = (e: xdr.SorobanAuthorizationEntry) => e.toXDR('base64');
export const entryFromBase64 = (s: string) => { try { return xdr.SorobanAuthorizationEntry.fromXDR(s, 'base64'); } catch (c) { throw bad('malformed entry', c); } };

interface Parsed { entry: xdr.SorobanAuthorizationEntry; address: string; args: Record<string, string>; signed: boolean }

function addressOf(e: xdr.SorobanAuthorizationEntry): string {
  const c = e.credentials();
  if (c.switch().name !== 'sorobanCredentialsAddress') throw bad('an entry does not use address credentials');
  return Address.fromScAddress(c.address().address()).toString();
}

function parseEntry(e: xdr.SorobanAuthorizationEntry, x: Sep45Expect): Parsed {
  const root = e.rootInvocation();
  if (root.subInvocations().length !== 0) throw bad('an entry has sub-invocations');
  if (root.function().switch().name !== 'sorobanAuthorizedFunctionTypeContractFn') throw bad('an entry is not a contract function call');
  const fn = root.function().contractFn();
  if (Address.fromScAddress(fn.contractAddress()).toString() !== x.webAuthContractId) throw bad('an entry targets a different contract than the anchor\'s WEB_AUTH_CONTRACT_ID');
  if (fn.functionName().toString() !== 'web_auth_verify') throw bad('an entry calls a function other than web_auth_verify');
  const args = fn.args();
  if (args.length !== 1 || args[0]!.switch().name !== 'scvMap' || !args[0]!.map()) throw bad('web_auth_verify must take exactly one map argument');
  const out: Record<string, string> = {};
  for (const kv of args[0]!.map()!) {
    if (kv.key().switch().name !== 'scvSymbol' || kv.val().switch().name !== 'scvString') throw bad('arguments must be Symbol → String');
    const k = kv.key().sym().toString(); if (k in out) throw bad(`duplicate argument "${k}"`);
    out[k] = kv.val().str().toString();
  }
  const sig = e.credentials().address().signature();
  return { entry: e, address: addressOf(e), args: out, signed: sig.switch().name !== 'scvVoid' };
}

export interface ValidatedChallenge { entries: xdr.SorobanAuthorizationEntry[]; clientIndex: number; nonce: string }

/** Full client-side validation (SEP-45 §Client). Throws AuthError('invalid_challenge' | 'tampered_signature'). */
export function validateChallenge(b64: string, x: Sep45Expect): ValidatedChallenge {
  if (!StrKey.isValidContract(x.clientAccount)) throw bad('client account is not a contract address');
  if (!StrKey.isValidContract(x.webAuthContractId)) throw bad('the anchor publishes no valid WEB_AUTH_CONTRACT_ID');
  if (!StrKey.isValidEd25519PublicKey(x.serverSigningKey)) throw bad('the anchor publishes no valid SIGNING_KEY');
  const entries = decodeEntries(b64);
  const parsed = entries.map((e) => parseEntry(e, x));

  // Identical, exactly-expected arguments in every entry.
  const first = parsed[0]!.args;
  for (const p of parsed) if (JSON.stringify(Object.entries(p.args).sort()) !== JSON.stringify(Object.entries(first).sort())) throw bad('entries carry different arguments');
  for (const k of ARG_KEYS_REQUIRED) if (typeof first[k] !== 'string' || first[k] === '') throw bad(`missing argument "${k}"`);
  for (const k of Object.keys(first)) if (!(ARG_KEYS_REQUIRED as readonly string[]).includes(k)) throw bad(`unexpected argument "${k}" (we sent no client_domain)`);
  if (first.account !== x.clientAccount) throw bad('the challenge is for a different account');
  if (first.home_domain !== x.homeDomain) throw bad('the challenge is for a different home domain');
  if (first.web_auth_domain !== x.webAuthDomain) throw bad('the challenge names a different web_auth_domain');
  if (first.web_auth_domain_account !== x.serverSigningKey) throw bad('the challenge names a different server account');
  if (first.nonce!.length < 8 || first.nonce!.length > 256) throw bad('implausible nonce');

  // Exactly one entry for the server (signed, verified) and one for the client (unsigned): no others.
  const server = parsed.filter((p) => p.address === x.serverSigningKey), client = parsed.filter((p) => p.address === x.clientAccount);
  if (server.length !== 1 || client.length !== 1 || parsed.length !== 2) throw bad('expected exactly one server entry and one client entry');
  if (!server[0]!.signed) throw bad('the server did not sign its entry');
  if (client[0]!.signed) throw bad('the client entry is already signed');
  verifyServerSignature(server[0]!.entry, x);
  return { entries, clientIndex: parsed.indexOf(client[0]!), nonce: first.nonce! };
}

/** The server's ed25519 signature over the Soroban authorization preimage (CAP-46-11). */
function verifyServerSignature(e: xdr.SorobanAuthorizationEntry, x: Sep45Expect): void {
  const c = e.credentials().address();
  const sig = c.signature();
  const fail = () => new AuthError('tampered_signature', 'The server\'s signature on the SEP-45 challenge did not verify');
  try {
    const vec = sig.vec(); const map = vec?.[0]?.map();
    if (!vec || vec.length !== 1 || !map) throw fail();
    const get = (k: string) => map.find((kv) => kv.key().sym().toString() === k)?.val().bytes();
    const pub = get('public_key'), s = get('signature');
    if (!pub || !s || Address.account(Buffer.from(pub)).toString() !== x.serverSigningKey) throw fail();
    const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(new xdr.HashIdPreimageSorobanAuthorization({
      networkId: hash(Buffer.from(x.networkPassphrase)), nonce: c.nonce(), signatureExpirationLedger: c.signatureExpirationLedger(), invocation: e.rootInvocation(),
    }));
    if (!Keypair.fromPublicKey(x.serverSigningKey).verify(hash(preimage.toXDR()), Buffer.from(s))) throw fail();
  } catch (err) { throw err instanceof AuthError ? err : fail(); }
}

/** What the wallet returned must be OUR entry, unmodified except for its credentials' signature (and expiry). */
export function validateSigned(original: xdr.SorobanAuthorizationEntry, signedB64: string, x: Sep45Expect): xdr.SorobanAuthorizationEntry {
  const bad2 = (m: string) => new AuthError('tampered_signature', `The wallet returned an unexpected SEP-45 entry: ${m}`);
  let signed: xdr.SorobanAuthorizationEntry;
  try { signed = xdr.SorobanAuthorizationEntry.fromXDR(signedB64, 'base64'); } catch { throw bad2('malformed'); }
  if (signed.credentials().switch().name !== 'sorobanCredentialsAddress') throw bad2('credentials type changed');
  if (addressOf(signed) !== x.clientAccount) throw bad2('different account');
  const a = original.credentials().address(), b = signed.credentials().address();
  if (a.nonce().toString() !== b.nonce().toString()) throw bad2('nonce changed');
  if (!signed.rootInvocation().toXDR().equals(original.rootInvocation().toXDR())) throw bad2('invocation changed');
  if (b.signature().switch().name === 'scvVoid') throw bad2('not signed');
  return signed;
}


// ─── Chain-dependent checks the spec requires of the client (expiry + footprint) ────────────────────────
/** Minimal JSON-RPC caller for a Soroban RPC endpoint (injected so tests need no network). */
export type SorobanRpc = (method: string, params: unknown) => Promise<any>;
/** Server entries must expire in the near future: already-expired is useless, absurdly far away is a replay window. */
export const MIN_LEDGERS_AHEAD = 3, MAX_LEDGERS_AHEAD = 17_280;       // ~15 s … ~24 h at 5 s/ledger

/** Every entry's signatureExpirationLedger must lie in (latest, latest + 24 h]. */
export async function checkExpiry(entries: xdr.SorobanAuthorizationEntry[], rpc: SorobanRpc, clientIndex = -1): Promise<void> {
  const latest = Number((await rpc('getLatestLedger', {}))?.sequence);
  if (!Number.isInteger(latest) || latest <= 0) throw bad('could not read the latest ledger to check the challenge expiry');
  for (const e of entries) {
    const exp = e.credentials().address().signatureExpirationLedger();
    // Anchor Platform 5.x leaves the CLIENT's entry unsigned with expiration 0 (found live): the wallet chooses it when it signs.
    // That entry is exempt only here, before signing (`clientIndex`); it is checked strictly after signing. The server entry never is.
    if (exp === 0 && clientIndex >= 0 && entries.indexOf(e) === clientIndex) continue;
    if (exp < latest + MIN_LEDGERS_AHEAD) throw bad('an entry\'s signature has expired or is about to');
    if (exp > latest + MAX_LEDGERS_AHEAD) throw bad('an entry\'s signature validity is implausibly long');
  }
}

/**
 * Current networks return SorobanTransactionData whose `ext` is union v1 (archived-entry indexes, CAP-66); the XDR codec of the
 * SDK major this package uses only knows v0 ("Bad union switch: 1", found against live testnet). The ext carries nothing this
 * check reads, so re-frame it as v0 and decode the rest (resources/footprint) with the normal codec. Any other ext version, or
 * any inconsistency, fails closed.
 */
export function normaliseSorobanData(b64: string): string {
  const raw = Buffer.from(b64, 'base64');
  if (raw.length < 8) throw new Error('truncated SorobanTransactionData');
  const v = raw.readInt32BE(0);
  if (v === 0) return b64;
  if (v !== 1) throw new Error(`unsupported SorobanTransactionData ext v${v}`);
  const n = raw.readUInt32BE(4);
  const skip = 8 + 4 * n;
  if (n > 100_000 || skip > raw.length) throw new Error('malformed SorobanResourcesExt');
  return Buffer.concat([Buffer.alloc(4), raw.subarray(skip)]).toString('base64');
}

/**
 * SEP-45 §Client: simulate the verification and require the read-write footprint to touch ONLY replay-protection nonce
 * entries. A challenge that would write anything else (a token balance, wallet state…) is rejected, so that signing it can
 * never authorise more than "log in". Fail-closed: if the footprint cannot be established the challenge is rejected.
 * Call with the (signed) entries as they will be posted, so the account's own `__check_auth` is exercised too.
 */
export async function checkFootprint(entries: xdr.SorobanAuthorizationEntry[], x: Sep45Expect, rpc: SorobanRpc): Promise<void> {
  const fn = entries[0]!.rootInvocation().function().contractFn();
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(fn);
  const tx = new TransactionBuilder(new Account(x.serverSigningKey, '0'), { fee: '100', networkPassphrase: x.networkPassphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth: entries })).setTimeout(30).build();
  const sim = await rpc('simulateTransaction', { transaction: tx.toXDR() });
  if (!sim || sim.error) throw bad(`the verification does not simulate successfully (${String(sim?.error ?? 'no result').slice(0, 80)})`);
  let keys: xdr.LedgerKey[];
  try { keys = xdr.SorobanTransactionData.fromXDR(normaliseSorobanData(String(sim.transactionData)), 'base64').resources().footprint().readWrite(); }
  catch (c) { throw bad('could not read the simulated footprint', c); }
  // Allowed read-write entries (observed against a live anchor + passkey wallet, and the spec's "optionally the instance key"):
  //   - replay-protection nonces;  - the web_auth contract's OWN instance entry (rent/TTL bump);
  //   - contract CODE entries (immutable: the host can only extend their TTL).
  // Anything else (a token balance, wallet storage, another contract's data…) is rejected.
  for (const k of keys) {
    const sw = k.switch().name;
    if (sw === 'contractCode') continue;
    if (sw === 'contractData') {
      const cd = k.contractData(), keySw = cd.key().switch().name;
      if (keySw === 'scvLedgerKeyNonce') continue;
      if (keySw === 'scvLedgerKeyContractInstance' && Address.fromScAddress(cd.contract()).toString() === x.webAuthContractId) continue;
    }
    throw bad('the verification would write state other than replay-protection nonces');
  }
}


// ─── The whole login, in ONE place (used by the SDK's sessions AND, via a generated copy, by first-party frontends) ──────────────
export interface Sep45LoginParams extends Sep45Expect {
  /** Signs ONE authorization entry (base64 in/out). Receives only an entry that passed validation. */
  signAuthEntry: (entryXdr: string) => Promise<string>;
  /** Fetch the challenge: base64 `SorobanAuthorizationEntries` (the spec's `authorization_entries`). */
  getChallenge: () => Promise<string>;
  /** Soroban RPC for the expiry and footprint checks. Required: there is no unchecked mode. */
  rpc: SorobanRpc;
  /** POST the signed entries (base64 vector); resolve with whatever the anchor answered (the token response). */
  postEntries: (entriesB64: string) => Promise<string>;
}
/**
 * validate challenge → check expiry → wallet signs ONE entry → re-validate it → simulate (footprint) → post. Nothing is signed that
 * failed validation and nothing is posted that failed a check. Returns what `postEntries` resolved to.
 */
export async function sep45Login(p: Sep45LoginParams): Promise<string> {
  const challenge = validateChallenge(await p.getChallenge(), p);
  const mine = challenge.entries[challenge.clientIndex]!;
  await checkExpiry(challenge.entries, p.rpc, challenge.clientIndex);
  const signed = validateSigned(mine, await p.signAuthEntry(entryToBase64(mine)), p);
  const entries = challenge.entries.map((e, i) => (i === challenge.clientIndex ? signed : e));
  await checkExpiry(entries, p.rpc);                          // strict: now the signed client entry must be in the window too
  await checkFootprint(entries, p, p.rpc);
  return p.postEntries(encodeEntries(entries));
}
