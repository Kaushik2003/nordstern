import BigNumber from 'bignumber.js';
import { InvalidParameterError } from './errors.js';
import type { AssetId } from './assets.js';

/**
 * Money is a DECIMAL STRING plus the asset it is denominated in. Numbers are rejected on
 * purpose: `0.1 + 0.2 !== 0.3`, and a `number` silently loses precision above 2^53.
 * Arithmetic uses bignumber.js; the string form is what crosses every API boundary.
 */
export interface Money { readonly asset: AssetId; readonly amount: string }

/** Stellar assets (incl. native) have 7 decimal places. */
export const STELLAR_DECIMALS = 7;
/** int64 stroop ceiling: 922,337,203,685.4775807 */
const MAX_INTEGER_DIGITS = 12;

/**
 * Fiat precision is the currency's ISO 4217 MINOR UNIT, not a constant: JPY has 0 decimals, KWD 3.
 * Only the exceptions to the common 2 are listed. A code not in this list is assumed to have 2 —
 * check it against ISO 4217 before enabling a new currency end-to-end.
 * (The aggregator's quote engine is still INR-only and rounds fiat to 2dp; see README "Limitations".)
 */
const FIAT_MINOR_UNITS: Readonly<Record<string, number>> = Object.freeze({
  // 0 decimals
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  // 3 decimals
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  // 4 decimals
  CLF: 4, UYW: 4,
});
export const FIAT_DEFAULT_DECIMALS = 2;
export const fiatDecimals = (code: string): number => FIAT_MINOR_UNITS[code] ?? FIAT_DEFAULT_DECIMALS;

export const decimalsFor = (asset: AssetId): number => (asset.kind === 'fiat' ? fiatDecimals(asset.code) : STELLAR_DECIMALS);

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/** Validate and normalise a decimal string (no sign, no exponent, no thousands separators). */
export function parseAmount(input: unknown, opts: { maxDecimals?: number; allowZero?: boolean } = {}): string {
  if (typeof input !== 'string') {
    throw new InvalidParameterError('Amounts must be decimal strings (e.g. "10.50"), not numbers');
  }
  const m = DECIMAL.exec(input.trim());
  if (!m) throw new InvalidParameterError(`Invalid amount "${input}": expected a non-negative decimal string like "10.50"`);
  const int = m[1] ?? '';
  // Trailing zeros carry no value ("100.0000" is exactly 100), so they don't count against precision.
  const frac = (m[2] ?? '').replace(/0+$/, '');
  const maxDecimals = opts.maxDecimals ?? STELLAR_DECIMALS;
  if (int.replace(/^0+(?=\d)/, '').length > MAX_INTEGER_DIGITS) throw new InvalidParameterError(`Amount "${input}" is too large`);
  if (frac.length > maxDecimals) throw new InvalidParameterError(`Amount "${input}" has more than ${maxDecimals} decimal places`);
  const n = new BigNumber(`${int}${frac ? '.' + frac : ''}`);
  if (!opts.allowZero && n.isZero()) throw new InvalidParameterError('Amount must be greater than zero');
  return n.toFixed(); // normalised: "010.500" → "10.5"
}

/** Build a `Money`, enforcing the asset's own precision. */
export function money(asset: AssetId, amount: string, opts: { allowZero?: boolean } = {}): Money {
  return Object.freeze({ asset, amount: parseAmount(amount, { maxDecimals: decimalsFor(asset), allowZero: opts.allowZero }) });
}

/** Fixed-decimals display/wire form, e.g. `formatAmount("10.5", 7) === "10.5000000"`. */
export function formatAmount(amount: string, decimals: number): string {
  return new BigNumber(parseAmount(amount, { maxDecimals: Math.max(decimals, STELLAR_DECIMALS), allowZero: true })).toFixed(decimals, BigNumber.ROUND_DOWN);
}

/** -1 / 0 / 1. Both operands are validated first, so garbage cannot compare "equal". */
export function compareAmounts(a: string, b: string): -1 | 0 | 1 {
  const c = new BigNumber(parseAmount(a, { allowZero: true })).comparedTo(new BigNumber(parseAmount(b, { allowZero: true })));
  return c === 0 || c === null ? 0 : c < 0 ? -1 : 1;
}
