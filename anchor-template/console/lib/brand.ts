// Per-anchor branding. One console image serves every anchor, so brand can't be
// baked at build time (no NEXT_PUBLIC_*). The provisioner injects plain env at runtime
// (same vars as the customer app — one branding pipeline), read in server components.
export interface Brand {
  name: string;
  displayName: string;
  slug: string;
  assetCode: string;
  accent: string;          // captured but NOT applied — the console always uses NordStern purple
  logoUrl: string | null;
  network: 'testnet' | 'mainnet';
}

const HEX = /^#([0-9a-fA-F]{6})$/;

export function getBrand(): Brand {
  const accent = process.env.ANCHOR_ACCENT ?? '';
  const name = process.env.ANCHOR_NAME ?? 'NordStern Anchor';
  const passphrase = process.env.NETWORK_PASSPHRASE ?? '';
  return {
    name,
    displayName: process.env.ANCHOR_DISPLAY_NAME?.trim() || name,
    slug: process.env.ANCHOR_SLUG ?? 'anchor',
    assetCode: process.env.ASSET_CODE ?? 'USDC',
    accent: HEX.test(accent) ? accent : '#ab9ff2',
    logoUrl: process.env.ANCHOR_LOGO_URL?.trim() || null,
    network: passphrase.includes('Public Global') ? 'mainnet' : 'testnet',
  };
}
