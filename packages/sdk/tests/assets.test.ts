import { describe, expect, it } from 'vitest';
import { assetEquals, fiatAsset, formatAsset, isValidIssuer, NATIVE, parseAsset, stellarAsset, InvalidParameterError } from '../src/index.js';

const ISSUER_A = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const ISSUER_B = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

describe('asset identity', () => {
  it('same ticker, different issuer ⇒ different assets (ticker is not identity)', () => {
    expect(assetEquals(stellarAsset('USDC', ISSUER_A), stellarAsset('USDC', ISSUER_B))).toBe(false);
    expect(assetEquals(stellarAsset('USDC', ISSUER_A), stellarAsset('USDC', ISSUER_A))).toBe(true);
  });
  it('native, issued and fiat are distinct kinds', () => {
    expect(assetEquals(NATIVE, stellarAsset('XLM', ISSUER_A))).toBe(false);
    expect(assetEquals(fiatAsset('INR'), stellarAsset('INR', ISSUER_A))).toBe(false);
  });
  it('round-trips through the canonical (SEP-38 style) string', () => {
    for (const a of [NATIVE, stellarAsset('USDC', ISSUER_A), fiatAsset('INR')]) expect(parseAsset(formatAsset(a))).toEqual(a);
    expect(formatAsset(NATIVE)).toBe('stellar:native');
    expect(formatAsset(stellarAsset('USDC', ISSUER_A))).toBe(`stellar:USDC:${ISSUER_A}`);
    expect(formatAsset(fiatAsset('INR'))).toBe('iso4217:INR');
  });
  it('refuses issuer-less issued assets and malformed ids instead of guessing', () => {
    for (const bad of ['stellar:USDC', 'USDC', 'stellar:USDC:notakey', 'stellar:USDC:' + ISSUER_A.slice(0, -1) + 'B', 'iso4217:inr', 'iso4217:INRX', 'stellar:', '', 'stellar:US DC:' + ISSUER_A, 'stellar:native:extra', 'x:y:z']) {
      expect(() => parseAsset(bad), bad).toThrow(InvalidParameterError);
    }
    expect(() => parseAsset(42 as unknown as string)).toThrow(InvalidParameterError);
  });
  it('validates issuer checksum (strkey), not just shape', () => {
    expect(isValidIssuer(ISSUER_A)).toBe(true);
    expect(isValidIssuer(ISSUER_A.slice(0, -1) + 'A')).toBe(false); // corrupted checksum
    expect(isValidIssuer('SBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5')).toBe(false); // a SECRET-style prefix is never an issuer
    expect(isValidIssuer(undefined)).toBe(false);
  });
  it('asset objects are frozen', () => {
    expect(Object.isFrozen(stellarAsset('USDC', ISSUER_A))).toBe(true);
  });
});
