/** Name, addresses and colours used by page metadata, icons and share images. */
export const siteConfig = {
  name: "NordStern",
  url: "https://nordstern.live",
  title: "NordStern: run your own Stellar anchor",
  description:
    "NordStern runs the servers, customer app and operator console behind a Stellar anchor in India. You bring the bank account, the liquidity and the approvals. Testnet pilot.",
  // Same values as public/site/site.css. Icons and share images render outside the page, so they cannot read it.
  colors: { plate: "#f8f6ea", ink: "#000000", green: "#000000", violet: "#45278f" },
  links: {
    twitter: "https://x.com/NordsternIN",
    github: "https://github.com/manovHacksaw/nordstern",
  },
} as const;
