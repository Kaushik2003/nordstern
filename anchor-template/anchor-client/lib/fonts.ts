import localFont from 'next/font/local';
import { JetBrains_Mono } from 'next/font/google';

/**
 * The NordStern typeface. Clear Sans only ships a regular cut, so anything heavier comes from
 * Archivo instead of a browser-synthesised bold.
 */
export const sans = localFont({
  src: [
    { path: '../public/fonts/ClearSansText-Regular.woff2', weight: '400', style: 'normal' },
    { path: '../public/fonts/Archivo-Variable.woff2', weight: '500 900', style: 'normal' },
  ],
  variable: '--ff-sans',
  display: 'swap',
  // The generated Arial fallback would catch the rupee sign before `currency` gets the chance.
  adjustFontFallback: false,
});

/** Archivo's extended cut: ₹ ₫ ₱ and accented Latin. Fetched only when a page uses one of them. */
export const currency = localFont({
  src: [{ path: '../public/fonts/Archivo-Extended.woff2', weight: '100 900', style: 'normal' }],
  variable: '--ff-currency',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1E00-1E9F, U+1EF2-1EFF, U+20A0-20AB, U+20AD-20C0, U+2C60-2C7F' }],
});

/** Reference codes and chain ids. */
export const mono = JetBrains_Mono({ variable: '--ff-mono', subsets: ['latin'], display: 'swap' });
