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

export { fiatDecimals } from './currency.js';
import { fiatDecimals } from './currency.js';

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
