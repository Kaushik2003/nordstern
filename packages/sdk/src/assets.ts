import { StrKey } from '@stellar/stellar-sdk';
import { isKnownFiat } from './currency.js';
import { InvalidParameterError } from './errors.js';

/**
 * Asset identity. A ticker is NOT an identity: two assets with the code `USDC` but different
 * issuers are different assets. So an issued Stellar asset ALWAYS carries its issuer here.
 *
 * Canonical string form follows SEP-38 / Anchor Platform asset ids, so it round-trips with
 * what anchors already speak:  `stellar:native` · `stellar:USDC:G…ISSUER` · `iso4217:INR`.
 * (Soroban contract tokens are deliberately not modelled yet; add a `{kind:'contract'}`
 * member when a feature needs one — the union is the only place that will change.)
 */
export type NativeAsset = { readonly kind: 'native' };
export type IssuedAsset = { readonly kind: 'stellar'; readonly code: string; readonly issuer: string };
export type FiatAsset = { readonly kind: 'fiat'; readonly code: string };
export type AssetId = NativeAsset | IssuedAsset | FiatAsset;

const STELLAR_CODE = /^[A-Za-z0-9]{1,12}$/;
const FIAT_CODE = /^[A-Z]{3}$/;

export const NATIVE: NativeAsset = Object.freeze({ kind: 'native' });

export function isValidIssuer(issuer: unknown): issuer is string {
  return typeof issuer === 'string' && StrKey.isValidEd25519PublicKey(issuer);
}

export function stellarAsset(code: string, issuer: string): IssuedAsset {
  if (!STELLAR_CODE.test(code)) throw new InvalidParameterError(`Invalid Stellar asset code "${code}" (1-12 alphanumerics)`);
  if (!isValidIssuer(issuer)) throw new InvalidParameterError(`Invalid issuer for ${code}: not a valid Stellar public key`);
  return Object.freeze({ kind: 'stellar', code, issuer });
}

export function fiatAsset(code: string): FiatAsset {
  if (!FIAT_CODE.test(code)) throw new InvalidParameterError(`Invalid fiat code "${code}" (3 uppercase letters, ISO 4217)`);
  // Unknown currencies are refused outright: their precision (and meaning) cannot be assumed.
  if (!isKnownFiat(code)) throw new InvalidParameterError(`Unknown fiat currency code "${code}" (not an ISO 4217 currency)`);
  return Object.freeze({ kind: 'fiat', code });
}

/** Canonical id string, e.g. `stellar:USDC:GBBD…`. */
export function formatAsset(a: AssetId): string {
  switch (a.kind) {
    case 'native': return 'stellar:native';
    case 'stellar': return `stellar:${a.code}:${a.issuer}`;
    case 'fiat': return `iso4217:${a.code}`;
  }
}

/** Inverse of `formatAsset`. Strict: an issued asset without an issuer is rejected, never guessed. */
export function parseAsset(id: string): AssetId {
  if (typeof id !== 'string') throw new InvalidParameterError('Asset id must be a string');
  const parts = id.split(':');
  if (parts[0] === 'iso4217' && parts.length === 2) return fiatAsset(parts[1] ?? '');
  if (parts[0] === 'stellar') {
    if (parts.length === 2 && parts[1] === 'native') return NATIVE;
    if (parts.length === 3) return stellarAsset(parts[1] ?? '', parts[2] ?? '');
  }
  throw new InvalidParameterError(`Unrecognised asset id "${id}" (expected stellar:native, stellar:CODE:ISSUER or iso4217:CODE)`);
}

export function assetEquals(a: AssetId, b: AssetId): boolean {
  return formatAsset(a) === formatAsset(b);
}
