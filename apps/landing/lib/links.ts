/**
 * Single source of truth for every destination the landing links to.
 *
 * Three buckets:
 *  - INTERNAL routes we own (real App-Router pages under app/).
 *  - EXTERNAL apps/services (founder onboarding, docs site, socials) — origins are
 *    env-overridable so testnet/staging/prod stay config, not code (AGENTS §6/§7).
 *  - STELLAR — official Stellar/SEP references we deliberately point at instead of
 *    duplicating protocol docs ourselves.
 *
 * Never hardcode a raw href in a component — reference these
 * so there is exactly one place to audit for dead links.
 */

import { siteConfig } from "@/lib/site";

/** Founder onboarding / "Talk to us" console (founder-console, register.*). */
const REGISTER_URL =
  process.env.NEXT_PUBLIC_REGISTER_URL ?? "https://register.nordstern.live";

/** Documentation site (the fumadocs `docs-website` app). */
const DOCS_ORIGIN =
  process.env.NEXT_PUBLIC_DOCS_URL ?? "https://docs.nordstern.live";

/** A page on the docs site, which serves from its root. `docs("engineering/architecture")` */
export function docs(path = ""): string {
  return path ? `${DOCS_ORIGIN}/${path}` : DOCS_ORIGIN;
}

/** Internal marketing routes (each backed by a real page under app/). */
export const ROUTES = {
  home: "/",
  about: "/about",
  contact: "/contact",
  security: "/security",
  privacy: "/privacy",
  terms: "/terms",
  cookies: "/cookies",
  roadmap: "/roadmap",
  integrations: "/integrations",
  architecture: "/architecture",
  identity: "/identity",
  anchorPlatform: "/anchor-platform",
  faq: "/faq",
  guides: "/guides",
} as const;

/** External apps/services. */
export const EXTERNAL = {
  register: REGISTER_URL,
  docs: docs(),
  ...siteConfig.links, // twitter, github
  evidence: `${siteConfig.links.github}/blob/main/docs/submission/EVIDENCE.md`,
  email: "hello@nordstern.live",
  sales: "sales@nordstern.live",
  support: "support@nordstern.live",
} as const;

export const MAILTO = {
  hello: `mailto:${EXTERNAL.email}`,
  sales: `mailto:${EXTERNAL.sales}`,
  support: `mailto:${EXTERNAL.support}`,
} as const;

/**
 * Official Stellar / SEP references. We link out to these rather than restating
 * protocol specs. GitHub SEP files + developers.stellar.org roots are stable.
 */
export const STELLAR = {
  anchorPlatform: "https://developers.stellar.org/platforms/anchor-platform",
  sep: (n: 1 | 6 | 10 | 12 | 24 | 31 | 38) =>
    `https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-${String(
      n,
    ).padStart(4, "0")}.md`,
} as const;

/** True for hrefs that must open with a full navigation / new tab (not next/link). */
export function isExternal(href: string): boolean {
  return /^(https?:)?\/\//.test(href) || href.startsWith("mailto:");
}
