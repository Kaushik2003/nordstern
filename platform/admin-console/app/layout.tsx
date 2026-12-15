import type { Metadata } from 'next';
import { sans, currency } from '@/lib/fonts';
import { Toaster } from '@nordstern/shared-ui';
import './globals.css';

export const metadata: Metadata = {
  title: 'NordStern Admin',
  description: 'Applications, anchors and accounts across NordStern. Staff only.',
  icons: '/nordstern-dark.png',
};

// Admin uses the `api` client directly (no react-query), so no QueryClient provider here.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${currency.variable} ${sans.variable}`}>
      <body>{children}<Toaster /></body>
    </html>
  );
}
