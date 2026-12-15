import crypto from 'crypto';
import { Account, Address, Asset, Contract, Keypair, Networks, Operation, StrKey, TransactionBuilder, Transaction, nativeToScVal, xdr } from '@stellar/stellar-sdk';

// ─── Wallet ownership proof (Identity Phase 1) ───────────────────────────────────
// A customer proves control of a Stellar address the SEP-10 way: the server issues a
// random nonce, embeds it in a challenge transaction whose SOURCE is the wallet address,
// and the wallet signs it. A signature that verifies against the address's ed25519 key —
// over a transaction we recognise and that carries our nonce — proves the holder controls
// the key. Nothing here is submitted to the network (sequence 0 makes it unsubmittable);
// it is a pure signing challenge.
//
// This mirrors the settlement path (the wallet already signs to move value); linking simply
// reuses the same capability at attach time. It is deliberately NOT a login mechanism —
// an external wallet is a signing capability, never an authenticator.

const CHALLENGE_DATA_KEY = 'nordstern wallet link';
export const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes — a link challenge is short-lived.

const isStellarAddress = (a: string) => /^G[A-Z2-7]{55}$/.test(a);

export function networkPassphrase(network: 'testnet' | 'mainnet'): string {
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

// Fresh, URL-safe nonce. Stored server-side bound to (customer, address); echoed inside the
// challenge so verify can confirm the signature is over THIS issuance, not a replay.
export function newNonce(): string {
  return crypto.randomBytes(24).toString('base64url'); // 32 chars, < varchar(64)
}

// Build the unsigned challenge transaction (XDR) the wallet will sign. Source = the address
// under proof, sequence 0. A single manage_data op carries the nonce so the signed artifact
// is unambiguously tied to this challenge.
export function buildChallengeXdr(address: string, nonce: string, network: 'testnet' | 'mainnet'): string {
  if (!isStellarAddress(address)) throw new Error('invalid address');
  const source = new Account(address, '0');
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: networkPassphrase(network),
  })
    .addOperation(Operation.manageData({ name: CHALLENGE_DATA_KEY, value: nonce }))
    .setTimeout(Math.ceil(CHALLENGE_TTL_MS / 1000))
    .build();
  return tx.toXDR();
}

// Verify a signed challenge. Returns true iff:
//   • the XDR parses under the expected network,
//   • its source account IS the address under proof,
//   • it carries our manage_data op with EXACTLY the expected nonce,
//   • and at least one signature is a valid ed25519 signature by `address` over the tx hash.
// Any deviation (tampered tx, wrong signer, altered nonce, replayed different challenge)
// fails closed.
export function verifySignedChallenge(
  signedXdr: string,
  address: string,
  expectedNonce: string,
  network: 'testnet' | 'mainnet',
): boolean {
  if (!isStellarAddress(address)) return false;
  let tx: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(signedXdr, networkPassphrase(network));
    // Fee-bump transactions are not a valid challenge shape here.
    if (!(parsed instanceof Transaction)) return false;
    tx = parsed;
  } catch {
    return false;
  }

  // Source must be the address whose ownership we are checking.
  if (tx.source !== address) return false;

  // Must carry our nonce, unmodified.
  const op = tx.operations.find(
    (o): o is Operation.ManageData => o.type === 'manageData' && o.name === CHALLENGE_DATA_KEY,
  );
  if (!op) return false;
  const value = op.value ? Buffer.from(op.value).toString('utf8') : '';
  if (value !== expectedNonce) return false; // security is the signature; the nonce just binds freshness

  // A signature by `address` over the transaction hash must be present.
  const kp = Keypair.fromPublicKey(address);
  const hash = tx.hash();
  return tx.signatures.some((sig) => {
    try {
      return kp.verify(hash, sig.signature());
    } catch {
      return false;
    }
  });
}


// ─── Contract (C...) accounts: smart-wallet ownership proof ─────────────────────────────────────────────────────
// A passkey smart wallet has no ed25519 key to sign a challenge transaction with, so ownership is proven the way
// the chain itself defines it: the wallet must AUTHORISE a Soroban invocation of its own, and the network must accept
// that authorisation (its `__check_auth` verifies the passkey). The challenge is a Soroban authorization entry for
// the native asset contract's `transfer(C, C, 0)` (a no-op that moves nothing and is NEVER submitted). We issue the
// entry (random nonce, short ledger expiry) and later verify, by simulating it in ENFORCING mode on the real network,
// that the wallet signed exactly that entry. Testnet only (smart wallets are testnet-only).

export const isContractAddress = (a: string) => StrKey.isValidContract(a);

const nativeSac = (network: 'testnet' | 'mainnet') => Asset.native().contractId(networkPassphrase(network));

function proofInvocation(address: string, network: 'testnet' | 'mainnet'): xdr.SorobanAuthorizedInvocation {
  const self = new Address(address).toScVal();
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
      contractAddress: new Address(nativeSac(network)).toScAddress(), functionName: 'transfer',
      args: [self, self, nativeToScVal(0n, { type: 'i128' })],
    })),
    subInvocations: [],
  });
}

/** The unsigned challenge entry (base64). `nonce` is a decimal int64 string, `expiryLedger` the last valid ledger. */
export function buildContractChallenge(address: string, nonce: string, expiryLedger: number, network: 'testnet' | 'mainnet'): string {
  if (!isContractAddress(address)) throw new Error('invalid contract address');
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: new Address(address).toScAddress(), nonce: xdr.Int64.fromString(nonce), signatureExpirationLedger: expiryLedger, signature: xdr.ScVal.scvVoid(),
    })),
    rootInvocation: proofInvocation(address, network),
  }).toXDR('base64');
}

export function newContractNonce(): string { return (BigInt('0x' + crypto.randomBytes(7).toString('hex'))).toString(); }   // < 2^56, positive int64

export type SimulateRpc = (txXdr: string) => Promise<{ error?: string } | undefined>;

/**
 * True iff `signedB64` is OUR entry (same address, nonce, expiry, and byte-identical invocation) now carrying a
 * signature that the network accepts when the transfer is simulated in enforcing mode. Everything else fails closed.
 */
export async function verifyContractChallenge(
  signedB64: string, address: string, nonce: string, expiryLedger: number, network: 'testnet' | 'mainnet',
  o: { simulate: SimulateRpc; simulationSource: string },
): Promise<boolean> {
  if (network !== 'testnet' || !isContractAddress(address)) return false;
  let entry: xdr.SorobanAuthorizationEntry;
  try { entry = xdr.SorobanAuthorizationEntry.fromXDR(signedB64, 'base64'); } catch { return false; }
  const cred = entry.credentials();
  if (cred.switch().name !== 'sorobanCredentialsAddress') return false;
  const a = cred.address();
  if (a.address().toXDR('base64') !== new Address(address).toScAddress().toXDR('base64')) return false;
  if (a.nonce().toString() !== nonce || a.signatureExpirationLedger() !== expiryLedger) return false;
  if (a.signature().switch().name === 'scvVoid') return false;                                   // must actually be signed
  if (entry.rootInvocation().toXDR('base64') !== proofInvocation(address, network).toXDR('base64')) return false;   // exactly our no-op, nothing else
  try {
    const self = new Address(address).toScVal();
    const tx = new TransactionBuilder(new Account(o.simulationSource, '0'), { fee: '100', networkPassphrase: networkPassphrase(network) })
      .addOperation(Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
          contractAddress: new Address(nativeSac(network)).toScAddress(), functionName: 'transfer', args: [self, self, nativeToScVal(0n, { type: 'i128' })],
        })),
        auth: [entry],
      }))
      .setTimeout(30).build();
    const r = await o.simulate(tx.toXDR());
    return !!r && !r.error;
  } catch { return false; }
}
