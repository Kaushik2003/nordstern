'use client';

// ── Passkey smart wallets (TESTNET ONLY) ────────────────────────────────────────────────────────────────
// A passkey wallet is a Soroban contract account (C…). It logs in with SEP-45 and RECEIVES deposits; withdrawals/selling stay on
// classic (G…) wallets. The passkey never leaves the device. Gas for creating the wallet is sponsored through a relayer GATEWAY
// that only accepts a short-lived ticket the business-server issues to a signed-in customer (/biz/customer/relayer-ticket).
//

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

// ── SEP-45 against THIS anchor ──────────────────────────────────────────────────────────────────────────────
// The ENTIRE login (contract/function/argument checks, server-signature verification, expiry ledger, simulated footprint, and
// re-validation of what the passkey returns) is the SDK's own implementation: `lib/sep45-vendored` is GENERATED from
// packages/sdk/src/sep45.ts and CI fails if it drifts. There is no second, weaker implementation here.
import { sep45Login } from '@/lib/sep45-vendored/sep45';

function tomlValue(toml: string, key: string): string | undefined { return new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm').exec(toml)?.[1]; }

export async function sep45Authorize(contractId: string): Promise<string> {
  const k = await kit();
  const host = location.host;                                     // the anchor's own host: SEP endpoints are routed on it
  const toml = await (await fetch('/.well-known/stellar.toml')).text();
  const serverSigningKey = tomlValue(toml, 'SIGNING_KEY'), webAuthContractId = tomlValue(toml, 'WEB_AUTH_CONTRACT_ID'), endpoint = tomlValue(toml, 'WEB_AUTH_FOR_CONTRACTS_ENDPOINT');
  if (!serverSigningKey || !webAuthContractId || !endpoint) throw new Error('This anchor does not support smart-wallet login.');
  if (new URL(endpoint).host !== host) throw new Error('This anchor\'s login endpoint is not on its own host.');
  if (tomlValue(toml, 'NETWORK_PASSPHRASE') !== NET_PASS) throw new Error('This anchor is on a different network.');

  let token = '';
  await sep45Login({
    clientAccount: contractId, homeDomain: host, webAuthDomain: host, serverSigningKey, webAuthContractId, networkPassphrase: NET_PASS,
    getChallenge: async () => {
      const r = await fetch(`/sep45/auth?account=${encodeURIComponent(contractId)}&home_domain=${encodeURIComponent(host)}`);
      if (!r.ok) throw new Error('The anchor could not start the login.');
      const j = (await r.json()) as { authorization_entries?: unknown };            // the spec's key; Anchor Platform >= 5.0.1
      if (typeof j.authorization_entries !== 'string') throw new Error('Unexpected login challenge');
      return j.authorization_entries;
    },
    rpc: async (method, params) => {
      const r = await fetch(cfg.rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const j = (await r.json()) as { result?: unknown; error?: unknown };
      if (j.error || j.result === undefined) throw new Error(`The Soroban RPC could not answer ${method}`);
      return j.result;
    },
    signAuthEntry: async (entryXdr) => {                                              // only an entry that passed validation reaches the passkey
      const signed = await k.signAuthEntry(entryXdr, { contextRuleIds: [0] });
      if (typeof signed !== 'string') throw new Error('The passkey did not sign');
      return signed;
    },
    postEntries: async (entriesB64) => {
      const r = await fetch('/sep45/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ authorization_entries: entriesB64 }) });
      if (!r.ok) throw new Error('The anchor rejected the login.');
      token = ((await r.json()) as { token?: string }).token ?? '';
      return '';
    },
  });
  if (!token) throw new Error('The anchor issued no token');
  return token;
}

// ── Prove ownership of the smart wallet to the customer profile (so "my transactions" and KYC reuse can include it) ─────────
// The identity service issues a no-op Soroban authorization (native-asset transfer(wallet, wallet, 0)); the passkey signs it and
// the NETWORK verifies it. Before the passkey signs anything we check, independently of the server, that the entry is exactly that
// no-op for THIS wallet: a hostile or compromised server must not be able to obtain a signature over a real transfer.
import { Address, Asset, xdr as sdkXdr } from 'stellar-sdk-13';
import { customer as identity, type Wallet } from '@/lib/customer';

export function assertHarmlessProofEntry(entryXdr: string, contractId: string): number {
  const e = sdkXdr.SorobanAuthorizationEntry.fromXDR(entryXdr, 'base64');
  const c = e.credentials();
  if (c.switch().name !== 'sorobanCredentialsAddress' || c.address().address().toXDR('base64') !== new Address(contractId).toScAddress().toXDR('base64')) throw new Error('The verification request is not for your wallet.');
  const root = e.rootInvocation();
  if (root.subInvocations().length) throw new Error('The verification request is unexpected.');
  const fn = root.function().contractFn();
  const self = new Address(contractId).toScVal().toXDR('base64');
  const amount = fn.args()[2];
  if (fn.contractAddress().toXDR('base64') !== new Address(Asset.native().contractId(NET_PASS)).toScAddress().toXDR('base64')
    || fn.functionName().toString() !== 'transfer' || fn.args().length !== 3
    || fn.args()[0]!.toXDR('base64') !== self || fn.args()[1]!.toXDR('base64') !== self
    || amount?.switch().name !== 'scvI128' || amount.i128().hi().toString() !== '0' || amount.i128().lo().toString() !== '0') {
    throw new Error('The verification request would move funds, so it was not signed.');
  }
  return c.address().signatureExpirationLedger();
}

export async function ensureContractWalletLinked(contractId: string): Promise<Wallet | null> {
  const linked = await identity.wallets().catch(() => [] as Wallet[]);
  const have = linked.find((w) => w.address === contractId);
  if (have) return have;
  const { entryXdr } = await identity.contractWalletChallenge(contractId);
  const expiry = assertHarmlessProofEntry(entryXdr, contractId);
  const k = await kit();
  const signed = await k.signAuthEntry(entryXdr, { contextRuleIds: [0], expiration: expiry });
  if (typeof signed !== 'string') throw new Error('The passkey did not sign');
  return identity.verifyContractWallet(contractId, signed, 'Passkey wallet');
}
