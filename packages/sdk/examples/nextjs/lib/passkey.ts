import type { ContractWalletAdapter } from '@nordstern/sdk';
import type { SmartAccountKit as Kit } from 'smart-account-kit';
import { config } from './config';

/** A passkey smart wallet (C… account). Testnet only. The passkey never leaves the device; the app only sees signed auth entries. */
export interface PasskeyWallet { kind: 'passkey'; address: string; adapter: ContractWalletAdapter; kit: Kit }

const TESTNET = 'Test SDF Network ; September 2015';
let kitPromise: Promise<Kit> | undefined;

/** Lazy: the kit (and WebAuthn) is only loaded when the user picks the passkey option. */
export function passkeyEnabled(): boolean { return !!config.passkey.webauthnVerifier && !!config.passkey.relayerUrl; }

async function getKit(): Promise<Kit> {
  if (!passkeyEnabled()) throw new Error('Passkey wallets are not configured (NEXT_PUBLIC_WEBAUTHN_VERIFIER and NEXT_PUBLIC_RELAYER_URL).');
  kitPromise ??= import('smart-account-kit').then(({ SmartAccountKit, IndexedDBStorage }) => new SmartAccountKit({
    rpcUrl: config.passkey.rpcUrl, networkPassphrase: TESTNET, accountWasmHash: config.passkey.wasmHash,
    webauthnVerifierAddress: config.passkey.webauthnVerifier, ...(config.passkey.ed25519Verifier ? { ed25519VerifierAddress: config.passkey.ed25519Verifier } : {}),
    relayerUrl: config.passkey.relayerUrl, rpName: 'Nordstern SDK example', storage: new IndexedDBStorage(),
  }));
  return kitPromise;
}

function toWallet(kit: Kit): PasskeyWallet {
  const contractId = kit.contractId;
  if (!contractId) throw new Error('No passkey wallet is connected.');
  const adapter: ContractWalletAdapter = {
    getPublicKey: async () => contractId,
    // The SDK has already validated this entry (contract, function, arguments, server signature, expiry, footprint). The passkey signs it for the DEFAULT rule only.
    signAuthEntry: async (entryXdr, { networkPassphrase }) => {
      if (networkPassphrase !== TESTNET) throw new Error('Passkey wallets are testnet-only here.');
      const signed = await kit.signAuthEntry(entryXdr, { contextRuleIds: [0] });
      if (typeof signed !== 'string') throw new Error('The passkey did not return a signed entry.');
      return signed;
    },
  };
  return { kind: 'passkey', address: contractId, adapter, kit };
}

/** First use: creates a passkey on this device and deploys the wallet (gas sponsored by the relayer). */
export async function createPasskeyWallet(): Promise<PasskeyWallet> {
  const kit = await getKit();
  await kit.createWallet('Nordstern SDK example', 'example-user', { autoSubmit: true });
  return toWallet(kit);
}

/** Returning user: restores the stored session silently, otherwise asks the browser for the passkey. */
export async function connectPasskeyWallet(): Promise<PasskeyWallet> {
  const kit = await getKit();
  if (!(await kit.connectWallet()) && !(await kit.connectWallet({ prompt: true }))) throw new Error('No passkey wallet found for this device. Create one first.');
  return toWallet(kit);
}

/**
 * Recovery + exit, so funds are never stranded:
 *  - addRecoveryKey: an OFFLINE backup key gets its OWN rule, limited to calls on `token` (it can move that asset out; it cannot add
 *    signers or reconfigure the wallet). It must not share the default rule: a rule with two signers needs BOTH.
 *  - transferOut: the passkey sends `amount` of `token` to any classic account.
 */
export async function addRecoveryKey(w: PasskeyWallet, token: string): Promise<{ secret: string; address: string }> {
  const [{ Keypair }, { createEd25519Signer, createCallContractContext }] = await Promise.all([import('@stellar/stellar-sdk'), import('smart-account-kit')]);
  if (!config.passkey.ed25519Verifier) throw new Error('NEXT_PUBLIC_ED25519_VERIFIER is not configured.');
  const kp = Keypair.random();
  const { publicKey } = w.kit.externalSigners.addEd25519FromSecret(kp.secret());
  const signer = createEd25519Signer(config.passkey.ed25519Verifier, Uint8Array.from((publicKey.match(/../g) ?? []).map((h) => parseInt(h, 16))) as never);
  const r = await w.kit.signAndSubmitAdmin(await w.kit.rules.add(createCallContractContext(token), 'Recovery: token', [signer], new Map()));
  if (!r.success) throw new Error(r.error?.message ?? 'Could not add the recovery key');
  return { secret: kp.secret(), address: kp.publicKey() };
}
export async function transferOut(w: PasskeyWallet, token: string, to: string, amount: number): Promise<string> {
  const r = await w.kit.transfer(token, to, amount);
  if (!r.success) throw new Error(r.error?.message ?? 'Transfer failed');
  return r.hash ?? '';
}
