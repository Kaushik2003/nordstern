import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { Motion } from "@/components/motion";
import { siteConfig } from "@/lib/site";
import "../public/site/site.css";
import "./pages.css";

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: { default: siteConfig.title, template: `%s | ${siteConfig.name}` },
  description: siteConfig.description,
  applicationName: siteConfig.name,
  formatDetection: { telephone: false, address: false, email: false },
  openGraph: { type: "website", siteName: siteConfig.name, locale: "en_IN" },
  twitter: { card: "summary_large_image", site: "@NordsternIN" },
};

export const viewport: Viewport = { colorScheme: "light", themeColor: siteConfig.colors.plate };

const organization = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: siteConfig.name,
  url: siteConfig.url,
  logo: `${siteConfig.url}/site/mark.png`,
  description: siteConfig.description,
  sameAs: Object.values(siteConfig.links),
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>
        {children}
        <Motion />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(organization) }} />
        <Analytics />
      </body>
    </html>
  );
}
