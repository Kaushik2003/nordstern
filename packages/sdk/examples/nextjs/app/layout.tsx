import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'NordStern SDK example', description: 'Find an anchor, compare prices, and buy or sell on the Stellar test network.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
