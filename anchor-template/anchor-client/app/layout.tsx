import type { Metadata } from 'next';
import './globals.css';
import { sans, currency, mono } from '@/lib/fonts';
import { getBrand } from '@/lib/brand';
import { BrandProvider } from '@/components/brand-context';
import { InitialIcon } from '@/components/brand-mark';
import { CustomerProvider } from '@/components/customer-context';

// White-label: getBrand() reads per-anchor env at REQUEST time, so every page must render
// dynamically. Without this, standalone builds prerender with build-time defaults and every
// anchor looks the same. One image, N branded anchors — only when dynamic.
export const dynamic = 'force-dynamic';

// Per-anchor title/description — white-label, no NordStern branding leaked to customers.
export function generateMetadata(): Metadata {
  const brand = getBrand();
  return {
    title: `${brand.name} — Customer account`,
    description: `Manage transfers with ${brand.name}.`,
    // Per-anchor favicon from the uploaded logo. Without one, InitialIcon draws the
    // anchor's initial in the browser; the empty icon stops a request for a file that does not exist.
    icons: { icon: brand.logoUrl || 'data:,' },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const brand = getBrand();
  // Colour is fixed to the NordStern brand palette for EVERY anchor (the per-anchor accent is
  // intentionally not applied to colour). Everything else — name, logo, asset, fiat, support —
  // stays white-label. The whole purple scale therefore resolves from globals.css tokens.
  // The wallet kit writes its theme variables onto <html> before React hydrates, hence the suppression.
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${currency.variable} ${mono.variable}`}>
      <body className="min-h-screen antialiased">
        <BrandProvider brand={brand}>
          {!brand.logoUrl && <InitialIcon />}
          <CustomerProvider>{children}</CustomerProvider>
        </BrandProvider>
      </body>
    </html>
  );
}
