import { InvalidParameterError } from './errors.js';

/**
 * ISO 4217 active currencies and their MINOR UNIT (decimal places). A code that is not in this
 * table is REJECTED, never assumed to have two decimals: guessing precision for an unknown
 * currency is how amounts get silently mis-scaled by 10x or 1000x.
 *
 * Maintained by hand from the ISO 4217 list (currency codes only: no metals, no test/"no currency"
 * codes). When ISO changes (new codes, redenominations) update this table and its test.
 */
const BY_DECIMALS: Record<0 | 2 | 3 | 4, string> = {
  0: 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF',
  2: `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CNY COP COU CRC CUP CVE CZK
      DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD LSL
      MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK
      SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD USN UYU UZS VED VES WST XCD YER ZAR ZMW ZWG`,
  3: 'BHD IQD JOD KWD LYD OMR TND',
  4: 'CLF UYW',
};

const TABLE = new Map<string, number>();
for (const [d, codes] of Object.entries(BY_DECIMALS)) {
  for (const c of codes.split(/\s+/).filter(Boolean)) {
    if (!/^[A-Z]{3}$/.test(c) || TABLE.has(c)) throw new Error(`currency table is inconsistent at "${c}"`);   // a programming error, caught at load
    TABLE.set(c, Number(d));
  }
}

export const isKnownFiat = (code: string): boolean => TABLE.has(code);
export const knownFiatCodes = (): string[] => [...TABLE.keys()].sort();

/** Decimal places for a fiat currency. Throws for a code ISO 4217 does not define. */
export function fiatDecimals(code: string): number {
  const d = TABLE.get(code);
  if (d === undefined) throw new InvalidParameterError(`Unknown fiat currency code "${code}" (not an ISO 4217 currency): refusing to guess its precision`);
  return d;
}
