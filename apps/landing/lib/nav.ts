import { EXTERNAL, MAILTO, ROUTES, docs } from "./links";

export type NavLink = { label: string; href: string };

/** Header links. nordstern.html carries the same list. */
export const HEADER: NavLink[] = [
  { label: "How it works", href: "/#network" },
  { label: "Console", href: "/#operators" },
  { label: "Payments", href: "/#integrations" },
  { label: "Developers", href: "/#developers" },
  { label: "Test results", href: "/#tested" },
  { label: "Questions", href: "/#guide" },
  { label: "Docs", href: docs() },
];

/** Footer columns. nordstern.html carries the same list. live/build.mjs holds that copy. */
export const FOOTER: { title: string; links: NavLink[] }[] = [
  {
    title: "Product",
    links: [
      { label: "Anchor servers", href: ROUTES.anchorPlatform },
      { label: "Architecture", href: ROUTES.architecture },
      { label: "Identity", href: ROUTES.identity },
      { label: "Integrations", href: ROUTES.integrations },
      { label: "Security", href: ROUTES.security },
    ],
  },
  {
    title: "Learn",
    links: [
      { label: "Documentation", href: docs() },
      { label: "Guides", href: ROUTES.guides },
      { label: "Questions", href: ROUTES.faq },
      { label: "Test log", href: EXTERNAL.evidence },
      { label: "Source code", href: EXTERNAL.github },
    ],
  },
  {
    title: "NordStern",
    links: [
      { label: "About", href: ROUTES.about },
      { label: "Roadmap", href: ROUTES.roadmap },
      { label: "Contact", href: ROUTES.contact },
      { label: "Email us", href: MAILTO.hello },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy", href: ROUTES.privacy },
      { label: "Terms", href: ROUTES.terms },
      { label: "Cookies", href: ROUTES.cookies },
    ],
  },
];
