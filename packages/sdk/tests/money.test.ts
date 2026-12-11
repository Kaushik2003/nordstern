import { describe, expect, it } from 'vitest';
import { compareAmounts, fiatAsset, formatAmount, InvalidParameterError, money, NATIVE, parseAmount, stellarAsset } from '../src/index.js';

const USDC = stellarAsset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');

describe('amounts are decimal strings, never floats', () => {
  it('rejects JS numbers (precision loss) and non-decimal text', () => {
    expect(() => parseAmount(10 as unknown as string)).toThrow(/decimal strings/);
    expect(() => parseAmount(0.1 + 0.2 as unknown as string)).toThrow(InvalidParameterError);
    for (const bad of ['', ' ', '1e3', '-1', '+1', '1,000', '1.', '.5', '0x10', 'NaN', 'Infinity', '1 000', '1.2.3']) {
      expect(() => parseAmount(bad, { allowZero: true }), bad).toThrow(InvalidParameterError);
    }
  });
  it('normalises, preserves exact digits, and enforces asset precision', () => {
    expect(parseAmount('010.500')).toBe('10.5');
    expect(parseAmount('0.1234567')).toBe('0.1234567');
    expect(money(USDC, '1.2345678').amount).toBe('1.2345678');
  });
  it('7 decimals for Stellar assets, 2 for fiat', () => {
    expect(() => money(USDC, '1.23456789')).toThrow(/more than 7/);
    expect(() => money(NATIVE, '1.23456789')).toThrow(/more than 7/);
    expect(money(fiatAsset('INR'), '10.25').amount).toBe('10.25');
    expect(() => money(fiatAsset('INR'), '10.255')).toThrow(/more than 2/);
  });
  it('rejects zero by default and amounts above the int64 stroop ceiling', () => {
    expect(() => money(USDC, '0')).toThrow(/greater than zero/);
    expect(money(USDC, '0', { allowZero: true }).amount).toBe('0');
    expect(() => parseAmount('9999999999999')).toThrow(/too large/); // 13 integer digits
    expect(parseAmount('922337203685.4775807')).toBe('922337203685.4775807');
  });
  it('keeps precision a float would lose', () => {
    // 2^53 + 1 cannot be represented as a JS number; as a string it is exact.
    expect(parseAmount('9007199254.7409931')).toBe('9007199254.7409931');
    expect(String(Number('9007199254740993'))).not.toBe('9007199254740993');
    expect(compareAmounts('0.3000000', '0.3')).toBe(0);
    expect(compareAmounts('0.1000001', '0.1')).toBe(1);
    expect(compareAmounts('99.9999999', '100')).toBe(-1);
  });
  it('compareAmounts validates both sides (garbage never compares equal)', () => {
    expect(() => compareAmounts('abc', 'abc')).toThrow(InvalidParameterError);
  });
  it('formatAmount renders fixed decimals, truncating (never rounding up)', () => {
    expect(formatAmount('10.5', 7)).toBe('10.5000000');
    expect(formatAmount('1.2399', 2)).toBe('1.23');
  });
  it('Money objects are frozen', () => {
    expect(Object.isFrozen(money(USDC, '1'))).toBe(true);
  });
});
