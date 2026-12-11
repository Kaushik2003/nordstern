import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'Nordstern SDK example', description: 'Discover anchors, compare quotes, deposit, withdraw and track on Stellar testnet.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
