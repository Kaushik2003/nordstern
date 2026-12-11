/**
 * Minimal SEP-1 reader. stellar.toml is untrusted input, so this reads ONLY the top-level
 * (pre-first-table) `KEY = "string"` entries the SDK needs, ignores everything else (arrays,
 * tables, comments), and never evaluates anything. Size is already capped by the HTTP layer.
 */
export interface AnchorToml {
  networkPassphrase?: string;
  webAuthEndpoint?: string;
  signingKey?: string;
  transferServerSep24?: string;
  // Kept for the future SEP-45 (contract account / passkey) flow; unused today.
  webAuthForContractsEndpoint?: string;
  webAuthContractId?: string;
}

const KEYS: Record<string, keyof AnchorToml> = {
  NETWORK_PASSPHRASE: 'networkPassphrase',
  WEB_AUTH_ENDPOINT: 'webAuthEndpoint',
  SIGNING_KEY: 'signingKey',
  TRANSFER_SERVER_SEP0024: 'transferServerSep24',
  WEB_AUTH_FOR_CONTRACTS_ENDPOINT: 'webAuthForContractsEndpoint',
  WEB_AUTH_CONTRACT_ID: 'webAuthContractId',
};

export function parseStellarToml(text: string): AnchorToml {
  const out: AnchorToml = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) break;                       // first table/array-of-tables: top-level section is over
    const m = /^([A-Z0-9_]+)\s*=\s*(?:"([^"\\]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
    const key = m ? KEYS[m[1]!] : undefined;
    if (m && key && out[key] === undefined) out[key] = m[2] ?? m[3] ?? '';   // first occurrence wins
  }
  return out;
}
