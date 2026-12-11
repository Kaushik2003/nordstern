'use client';

// ── Passkey smart wallets (TESTNET ONLY) ────────────────────────────────────────────────────────────────
// A passkey wallet is a Soroban contract account (C…). It logs in with SEP-45 and RECEIVES deposits; withdrawals/selling stay on
// classic (G…) wallets. The passkey never leaves the device. Gas for creating the wallet is sponsored through a relayer GATEWAY
// that only accepts a short-lived ticket the business-server issues to a signed-in customer (/biz/customer/relayer-ticket).
//
// Validation note: this is the anchor's OWN first-party client talking to its own anchor on its own origin. It still checks the
// challenge's contract, function, account and home domain before the passkey signs, but the exhaustive SEP-45 client validation
// (server-signature verification, expiry ledger, simulated footprint) lives in @nordstern/sdk, which is what third-party apps use.

const NET_PASS = process.env.NEXT_PUBLIC_NET_PASS ?? 'Test SDF Network ; September 2015';
const cfg = {
  rpcUrl: process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org',
  wasmHash: process.env.NEXT_PUBLIC_SMART_ACCOUNT_WASM || 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
  webauthnVerifier: process.env.NEXT_PUBLIC_WEBAUTHN_VERIFIER || '',
  // Where the anchor's login contract lives is read from ITS stellar.toml, never hard-coded.
};

/** Smart wallets are offered only on testnet and only when the contracts are configured. */
export const passkeyAvailable = (): boolean => process.env.NEXT_PUBLIC_IS_MAINNET !== 'true' && !!cfg.webauthnVerifier;
export const isContractAddress = (a: string): boolean => /^C[A-Z2-7]{55}$/.test(a);

type Kit = import('smart-account-kit').SmartAccountKit;
let kitP: Promise<Kit> | undefined;

async function relayerUrl(): Promise<string> {
  const r = await fetch('/biz/customer/relayer-ticket', { credentials: 'include' });
  if (!r.ok) throw new Error('Wallet creation is not available right now.');
  return (await r.json()).relayerUrl as string;
}

async function kit(): Promise<Kit> {
  if (!passkeyAvailable()) throw new Error('Passkey wallets are not available here.');
  kitP ??= (async () => {
    const { SmartAccountKit, IndexedDBStorage } = await import('smart-account-kit');
    return new SmartAccountKit({ rpcUrl: cfg.rpcUrl, networkPassphrase: NET_PASS, accountWasmHash: cfg.wasmHash, webauthnVerifierAddress: cfg.webauthnVerifier,
      relayerUrl: await relayerUrl(), rpName: 'Your wallet', storage: new IndexedDBStorage() });
  })();
  return kitP;
}

/** Creates a passkey on this device + the smart wallet (first time) or restores the one already on this device. */
export async function connectPasskey(create: boolean): Promise<string> {
  const k = await kit();
  if (create) { await k.createWallet('Your wallet', 'customer', { autoSubmit: true }); }
  else if (!(await k.connectWallet()) && !(await k.connectWallet({ prompt: true }))) throw new Error('No passkey wallet found on this device. Create one first.');
  if (!k.contractId) throw new Error('The wallet could not be opened.');
  return k.contractId;
}
export async function passkeyAvailableOnDevice(): Promise<string | null> {
  if (!passkeyAvailable()) return null;
  try { const k = await kit(); return (await k.connectWallet()) ? (k.contractId ?? null) : null; } catch { return null; }
}

// ── SEP-45 against THIS anchor (same origin: the AP's /sep45/auth is routed on the anchor's host) ──────────────────
function splitEntries(b64: string, xdr: typeof import('@stellar/stellar-sdk').xdr): { entry: ReturnType<typeof xdr.SorobanAuthorizationEntry.fromXDR>; raw: Uint8Array }[] {
  const buf = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); const n = new DataView(buf.buffer).getUint32(0);
  if (n < 1 || n > 3 || buf.length > 20_000) throw new Error('Unexpected login challenge');
  const out: { entry: ReturnType<typeof xdr.SorobanAuthorizationEntry.fromXDR>; raw: Uint8Array }[] = []; let off = 4;
  while (out.length < n) {
    let found = false;
    for (let end = off + 60; end <= buf.length && !found; end += 4) {
      try { const e = xdr.SorobanAuthorizationEntry.fromXDR(buf.subarray(off, end) as never); if (e.toXDR().length === end - off) { out.push({ entry: e, raw: buf.subarray(off, end) }); off = end; found = true; } } catch { /* keep growing */ }
    }
    if (!found) throw new Error('Unexpected login challenge');
  }
  if (off !== buf.length) throw new Error('Unexpected login challenge');
  return out;
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

export async function sep45Authorize(contractId: string): Promise<string> {
  const k = await kit();
  const { xdr, Address, scValToNative } = await import('@stellar/stellar-sdk');
  const toml = await (await fetch('/.well-known/stellar.toml')).text();
  const webAuthContract = /WEB_AUTH_CONTRACT_ID\s*=\s*"(C[A-Z2-7]{55})"/.exec(toml)?.[1];
  if (!webAuthContract) throw new Error('This anchor does not support smart-wallet login.');
  const r = await fetch(`/sep45/auth?account=${contractId}&home_domain=${encodeURIComponent(location.host)}`);
  if (!r.ok) throw new Error(`Login challenge failed: ${await r.text()}`);
  const challenge = (await r.json()).authorization_entries as string;                     // spec key; Anchor Platform >= 5.0.1
  if (typeof challenge !== 'string') throw new Error('Unexpected login challenge');
  const parts = splitEntries(challenge, xdr);
  let mine = -1;
  parts.forEach(({ entry }, i) => {
    const cred = (entry as never as { credentials: { address?: { address: never }; addressV2?: { address: never } } }).credentials;
    const addr = Address.fromScAddress((cred.address ?? cred.addressV2)!.address).toString();
    const root = (entry as never as { rootInvocation: { function: { contractFn: { contractAddress: never; functionName: string | Uint8Array; args: unknown[] } }; subInvocations: unknown[] } }).rootInvocation;
    const fn = root.function.contractFn; const name = typeof fn.functionName === 'string' ? fn.functionName : new TextDecoder().decode(fn.functionName);
    if (root.subInvocations.length !== 0 || name !== 'web_auth_verify' || Address.fromScAddress(fn.contractAddress).toString() !== webAuthContract) throw new Error('Unexpected login challenge');
    const args = scValToNative(fn.args[0] as never) as Record<string, string>;
    if (args.account !== contractId || args.home_domain !== location.host) throw new Error('Unexpected login challenge');
    if (addr === contractId) { if (mine !== -1) throw new Error('Unexpected login challenge'); mine = i; }
  });
  if (mine === -1) throw new Error('Unexpected login challenge');
  const signed = await k.signAuthEntry(b64(parts[mine]!.raw), { contextRuleIds: [0] });          // the passkey prompt ("secure confirmation")
  if (typeof signed !== 'string') throw new Error('The passkey did not sign');
  const signedRaw = Uint8Array.from(atob(signed), (c) => c.charCodeAt(0));
  const head = new Uint8Array(4); new DataView(head.buffer).setUint32(0, parts.length);
  const joined = new Uint8Array([...head, ...parts.flatMap((p, i) => [...(i === mine ? signedRaw : p.raw)])]);
  const res = await fetch('/sep45/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ authorization_entries: b64(joined) }) });
  if (!res.ok) throw new Error(`Login failed: ${await res.text()}`);
  return (await res.json()).token as string;
}
