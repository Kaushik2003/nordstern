import { describe, expect, it } from 'vitest';
import { compareAmounts, fiatAsset, fiatDecimals, isKnownFiat, knownFiatCodes, formatAmount, InvalidParameterError, money, NATIVE, parseAmount, stellarAsset } from '../src/index.js';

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

  describe('fiat precision follows ISO 4217 minor units (not a hardcoded 2)', () => {
    it('knows the common exceptions and defaults to 2', () => {
      expect([fiatDecimals('INR'), fiatDecimals('USD'), fiatDecimals('EUR')]).toEqual([2, 2, 2]);
      expect([fiatDecimals('JPY'), fiatDecimals('KRW'), fiatDecimals('VND')]).toEqual([0, 0, 0]);
      expect([fiatDecimals('KWD'), fiatDecimals('BHD'), fiatDecimals('TND')]).toEqual([3, 3, 3]);
      expect(fiatDecimals('CLF')).toBe(4);
    });
    it('enforces them in money()', () => {
      expect(money(fiatAsset('JPY'), '1500').amount).toBe('1500');
      expect(() => money(fiatAsset('JPY'), '1500.5')).toThrow(/more than 0/);
      expect(money(fiatAsset('KWD'), '1.234').amount).toBe('1.234');
      expect(() => money(fiatAsset('KWD'), '1.2345')).toThrow(/more than 3/);
      expect(() => money(fiatAsset('INR'), '1.234')).toThrow(/more than 2/);
    });
  });
  it('trailing zeros carry no value and do not count against precision ("100.0000" is exactly 100)', () => {
    expect(money(fiatAsset('INR'), '100.0000').amount).toBe('100');
    expect(money(fiatAsset('INR'), '100.5000').amount).toBe('100.5');
    expect(money(USDC, '1.2345670').amount).toBe('1.234567');
    expect(() => money(fiatAsset('INR'), '100.0010')).toThrow(/more than 2/);   // a real digit is still rejected
  });

  describe('unknown currencies are rejected, never assumed to have 2 decimals', () => {
    it('refuses codes ISO 4217 does not define', () => {
      for (const code of ['ZZZ', 'ABC', 'XXX', 'XTS', 'XAU', 'XAG', 'BTC', 'USDC', 'EU', 'usd', '', 'US1']) {
        expect(() => fiatAsset(code), code).toThrow(InvalidParameterError);
        expect(() => fiatDecimals(code), code).toThrow(InvalidParameterError);
      }
      expect(isKnownFiat('ZZZ')).toBe(false);
    });
    it('the table is sane: well-formed, unique, and correct for well-known currencies', () => {
      const codes = knownFiatCodes();
      expect(codes.length).toBeGreaterThan(150);
      expect(codes.every((c) => /^[A-Z]{3}$/.test(c))).toBe(true);
      expect(new Set(codes).size).toBe(codes.length);
      const dp = (c: string) => fiatDecimals(c);
      expect([dp('INR'), dp('USD'), dp('EUR'), dp('GBP'), dp('AED'), dp('NGN'), dp('PHP'), dp('BRL'), dp('MXN'), dp('KES')]).toEqual(Array(10).fill(2));
      expect([dp('JPY'), dp('KRW'), dp('VND'), dp('CLP'), dp('ISK'), dp('UGX'), dp('XOF'), dp('XAF')]).toEqual(Array(8).fill(0));
      expect([dp('KWD'), dp('BHD'), dp('OMR'), dp('JOD'), dp('TND'), dp('IQD'), dp('LYD')]).toEqual(Array(7).fill(3));
      expect([dp('CLF'), dp('UYW')]).toEqual([4, 4]);
    });
  });
});
