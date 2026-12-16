import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'NordStern SDK example', description: 'Find an anchor, compare prices, and buy or sell on the Stellar test network.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="appbar">
          <span className="brand"><img src="/nordstern-dark.png" alt="" width={28} height={28} className="logo-light" /><img src="/nordstern-light.png" alt="" width={28} height={28} className="logo-dark" />NordStern <span className="brand-sub">SDK example</span></span>
          <span className="status"><i aria-hidden="true" />Stellar testnet</span>
        </div>
        {children}
        <footer className="foot-bar">Built with <b>@nordstern/sdk</b>. Testnet only, no real money.</footer>
      </body>
    </html>
  );
}
