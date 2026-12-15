import { describe, expect, it } from 'vitest';
import BigNumber from 'bignumber.js';
import { computeBuy, computeSell } from '../quoteV1.js';

const bn = (s: string) => new BigNumber(s);

describe('quote maths (decimal, never floats)', () => {
  it('buy: floors the asset, rounds the fee UP, and nets exactly', () => {
    // 1000 INR @ 88.50 → 11.2994350 gross; fee = 0 + 11.2994350*0.01 = 0.1129943 (7dp, rounded up from …4350)
    const m = computeBuy(bn('1000'), bn('88.5'), bn('0'), bn('0.01'))!;
    expect(m.asset.plus(m.feeAsset).toFixed(7)).toBe('11.2994350');
    expect(m.feeAsset.toFixed(7)).toBe('0.1129944'); // ROUND_UP, never under-state a fee
    expect(m.asset.toFixed(7)).toBe('11.1864406');
  });

  it('avoids the classic float error (0.1 + 0.2)', () => {
    const m = computeBuy(bn('0.3'), bn('1'), bn('0'), bn('0'))!;
    expect(m.asset.toFixed(7)).toBe('0.3000000');
  });

  it('sell: net asset × rate, floored to paise', () => {
    const m = computeSell(bn('10'), bn('88.5'), bn('0.1'), bn('0'))!;
    expect(m.feeAsset.toFixed(7)).toBe('0.1000000');
    expect(m.fiat.toFixed(2)).toBe('876.15'); // 9.9 × 88.5
  });

  it('returns null when the fee consumes the whole amount (no negative/zero quotes)', () => {
    expect(computeBuy(bn('10'), bn('88.5'), bn('5'), bn('0'))).toBeNull();
    expect(computeSell(bn('1'), bn('88.5'), bn('1'), bn('0'))).toBeNull();
  });

  it('never yields NaN/Infinity from a zero or garbage rate', () => {
    expect(computeBuy(bn('100'), bn('0'), bn('0'), bn('0'))).toBeNull();
    expect(computeBuy(bn('100'), bn('abc'), bn('0'), bn('0'))).toBeNull();
  });
});
