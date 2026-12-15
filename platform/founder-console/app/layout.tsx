import type { Metadata } from 'next';
import { sans, currency } from '@/lib/fonts';
import { Toaster } from '@nordstern/shared-ui';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'NordStern for founders',
  description: 'Apply for a Stellar anchor, launch it and open its consoles.',
  icons: '/nordstern-dark.png',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${currency.variable} ${sans.variable}`}>
      <body>
        <Providers>{children}</Providers>
        <Toaster />
      </body>
    </html>
  );
}
