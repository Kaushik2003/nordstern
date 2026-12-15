import { Keypair, StrKey, Transaction, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';
import { AuthError } from './errors.js';

/**
 * SEP-10 challenge validation. All cryptography and XDR parsing is stellar-sdk's
 * (`WebAuth.readChallengeTx`, `Keypair.verify`, `TransactionBuilder.fromXDR`); nothing here
 * hand-rolls a signature check. `readChallengeTx` already verifies: sequence 0, tx source =
 * server key, a manageData auth op whose source is the client, "<homeDomain> auth" key, a
 * 64-byte nonce, non-infinite and unexpired time bounds, server signature, and that any extra
 * op is a server-sourced manageData. We ADD what it does not: our own network passphrase on
 * the server signature (a different network fails the signature check), client binding, no memo,
 * the exact operation set (auth + web_auth_domain, nothing else — no client_domain), a REQUIRED
 * web_auth_domain, minTime not in the future and a bounded lifetime.
 */
export const MAX_CHALLENGE_LIFETIME_SEC = 3600;
export const CLOCK_SKEW_SEC = 60;

export interface ChallengeParams {
  challengeXdr: string;
  serverSigningKey: string;
  networkPassphrase: string;
  homeDomain: string;
  webAuthDomain: string;
  clientAccount: string;
  /** ms since epoch */
  now: number;
}

const fail = (reason: ConstructorParameters<typeof AuthError>[0], msg: string, cause?: unknown) => new AuthError(reason, msg, { cause });

export function validateChallenge(p: ChallengeParams): Transaction {
  if (!StrKey.isValidEd25519PublicKey(p.serverSigningKey)) throw fail('anchor_misconfigured', 'The anchor\'s SIGNING_KEY is not a valid public key');
  let read: ReturnType<typeof WebAuth.readChallengeTx>;
  try {
    read = WebAuth.readChallengeTx(p.challengeXdr, p.serverSigningKey, p.networkPassphrase, p.homeDomain, p.webAuthDomain);
  } catch (cause) {
    throw fail('invalid_challenge', `The anchor's challenge is invalid: ${(cause as Error).message}`.slice(0, 300), cause);
  }
  const tx = read.tx as Transaction;
  if (read.clientAccountID !== p.clientAccount) throw fail('invalid_challenge', 'The challenge is for a different account than the wallet\'s');
  if (tx.memo.type !== 'none') throw fail('invalid_challenge', 'The challenge carries an unexpected memo');

  // Exactly: [0] "<homeDomain> auth" (checked by the library) and [1] web_auth_domain from the server.
  const ops = tx.operations;
  const webAuth = ops[1];
  if (ops.length !== 2 || !webAuth || webAuth.type !== 'manageData' || webAuth.name !== 'web_auth_domain'
    || webAuth.source !== p.serverSigningKey || webAuth.value?.toString('utf8') !== p.webAuthDomain) {
    throw fail('invalid_challenge', 'The challenge has an unexpected operation set (expected exactly the auth and web_auth_domain operations)');
  }

  const tb = tx.timeBounds;
  const min = Number(tb?.minTime ?? 0), max = Number(tb?.maxTime ?? 0);
  const nowSec = Math.floor(p.now / 1000);
  if (!tb || max === 0) throw fail('invalid_challenge', 'The challenge has no expiry');
  if (max <= nowSec) throw fail('challenge_expired', 'The challenge has expired');
  if (min > nowSec + CLOCK_SKEW_SEC) throw fail('invalid_challenge', 'The challenge is not valid yet (clock skew or replayed future challenge)');
  if (max - min > MAX_CHALLENGE_LIFETIME_SEC) throw fail('invalid_challenge', 'The challenge lifetime is unreasonably long');
  return tx;
}

/**
 * After the wallet signs: it must have signed EXACTLY the challenge we validated (same hash ⇒ same
 * source, ops, sequence, memo, time bounds), keep the server's signature, and add a VALID signature
 * from the client account. A wallet (or anything between) cannot smuggle in a different transaction.
 */
export function validateSignedChallenge(challenge: Transaction, signedXdr: string, clientAccount: string, serverSigningKey: string, networkPassphrase: string): string {
  let signed: ReturnType<typeof TransactionBuilder.fromXDR>;
  try { signed = TransactionBuilder.fromXDR(signedXdr, networkPassphrase); } catch (cause) {
    throw fail('tampered_signature', 'The wallet returned something that is not a valid transaction', cause);
  }
  if (!(signed instanceof Transaction)) throw fail('tampered_signature', 'The wallet returned a fee-bump transaction');
  const hash = signed.hash();
  if (!hash.equals(challenge.hash())) throw fail('tampered_signature', 'The wallet returned a different transaction than the challenge it was given');
  const signedBy = (key: string) => {
    const kp = Keypair.fromPublicKey(key);
    return signed.signatures.some((s) => kp.verify(hash, s.signature()));
  };
  if (!signedBy(serverSigningKey)) throw fail('tampered_signature', 'The anchor\'s signature is missing from the signed challenge');
  if (!signedBy(clientAccount)) throw fail('tampered_signature', 'The wallet did not produce a valid signature for its own account');
  return signed.toXDR();
}

export type AccountKind = 'classic' | 'contract' | 'muxed' | 'invalid';
/** Account-type routing point: SEP-10 serves `classic`; `contract` (C…) belongs to a future SEP-45 flow. */
export function classifyAccount(address: string): AccountKind {
  if (StrKey.isValidEd25519PublicKey(address)) return 'classic';
  if (StrKey.isValidContract(address)) return 'contract';
  if (StrKey.isValidMed25519PublicKey(address)) return 'muxed';
  return 'invalid';
}
