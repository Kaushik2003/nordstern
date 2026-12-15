import type { Metadata, Viewport } from 'next';
import { RootProvider } from 'fumadocs-ui/provider/next';
import './global.css';
import { archivo, clear } from '@/lib/fonts';

export const metadata: Metadata = {
  metadataBase: new URL('https://docs.nordstern.live'),
  title: {
    default: 'NordStern documentation',
    template: '%s | NordStern Docs',
  },
  description:
    'How to set up, run and build on a Stellar anchor with NordStern. Testnet pilot.',
  applicationName: 'NordStern Docs',
  openGraph: {
    type: 'website',
    siteName: 'NordStern Docs',
    title: 'NordStern Docs',
    description:
      'How to set up, run and build on a Stellar anchor with NordStern.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'NordStern Docs',
    description: 'How to set up, run and build on a Stellar anchor with NordStern.',
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8f6ea' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      className={`${clear.variable} ${archivo.variable}`}
      suppressHydrationWarning
    >
      <body className="flex flex-col min-h-screen font-sans antialiased">
        {/* Light is the default theme; the toggle still allows dark. */}
        <RootProvider theme={{ defaultTheme: 'light', enableSystem: false }}>
          {children}
        </RootProvider>
      </body>
    </html>
  );
}
