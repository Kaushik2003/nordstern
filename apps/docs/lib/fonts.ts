import localFont from 'next/font/local';

/** Body text. One weight only, so anything bold uses Archivo instead. */
export const clear = localFont({ src: '../public/fonts/ClearSansTextRegular.woff2', weight: '400', variable: '--ff-clear', display: 'swap' });

/** Headings, labels and bold text. */
export const archivo = localFont({ src: '../public/fonts/Archivo-Variable.woff2', weight: '500 900', variable: '--ff-archivo', display: 'swap' });
