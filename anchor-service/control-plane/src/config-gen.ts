import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { Contract } from '@stellar/stellar-sdk';
import { IS_EXTERNAL_ASSET } from './assetModel.js';
import { MORE_INFO_PATH } from './sep24Routes.js';

// ─── Per-anchor config generation (DL-008) ─────────────────────────────────────
// Each anchor gets its own generated Anchor Platform config, stellar.toml (SEP-1),
// and assets.yaml, written into a per-slug directory. Templates are kept inline
// (rather than files) so they survive the tsc → dist Docker build without extra
// COPY steps.
//
// Host-path note (see plan "Host-path gotcha"): control-plane WRITES into
// ANCHOR_CONFIG_DIR (a path inside this container). The orchestrator BIND-MOUNTS
// the corresponding HOST path (ANCHOR_CONFIG_HOST_ROOT/<slug>) into the AP
// container at /config. The two roots point at the same host directory.

const ANCHOR_CONFIG_DIR   = process.env.ANCHOR_CONFIG_DIR   ?? '/anchor-configs';
const NETWORK             = (process.env.STELLAR_NETWORK    ?? 'TESTNET').toUpperCase();
const HORIZON_URL         = process.env.HORIZON_URL         ?? 'https://horizon-testnet.stellar.org';
const NETWORK_PASSPHRASE  = process.env.NETWORK_PASSPHRASE  ?? 'Test SDF Network ; September 2015';
// Public URL scheme for the anchor's SEP endpoints in stellar.toml / AP config. Local
// dev is plain http; prod sets ANCHOR_PUBLIC_SCHEME=https so wallets get valid TLS URLs
// (real wallets reject non-HTTPS SEP endpoints).
const PUBLIC_SCHEME       = (process.env.ANCHOR_PUBLIC_SCHEME ?? 'http').toLowerCase();
// SEP-45 (contract-account / passkey smart-wallet web auth). Enabled per-anchor ONLY when a
// web-auth verifier contract id is provided (SEP45_WEB_AUTH_CONTRACT_ID — the canonical
// stellar/sep45-reference `web_auth` contract, deployed to the active network). Empty → SEP-45
// stays off and anchors provision SEP-10-only, exactly as before. When on, the AP also needs a
// Soroban RPC url to simulate the challenge (classic SEP-24/observer stay on horizon).
const SEP45_CONTRACT_ID   = process.env.SEP45_WEB_AUTH_CONTRACT_ID ?? '';
const SOROBAN_RPC_URL     = process.env.SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org';
const SEP45_CONFIGURED    = SEP45_CONTRACT_ID.length > 0;
let SEP45_ENABLED         = SEP45_CONFIGURED;     // narrowed per generation by sep45ContractLive()

export interface AnchorConfigInput {
  slug: string;
  homeDomain: string;         // e.g. acme.anchors.localhost
  database: string;           // e.g. anchordb_acme (DNS/identifier-safe)
  assetCode: string;
  assetIssuer: string;        // issuer public key
  distributionPublic: string; // distribution public key
  signingPublic: string;      // SEP-10 signing public key
  orgName: string;
}

function anchorPlatformYaml(a: AnchorConfigInput): string {
  return `# Generated per-anchor Anchor Platform config for "${a.slug}" (DL-008).
version: 1

stellar_network:
  network: ${NETWORK}
  horizon_url: ${HORIZON_URL}${SEP45_ENABLED ? `
  # SEP-45's Sep45Service casts the ledger to StellarRpc — with type: horizon the AP dies at
  # startup: "class ...ledger.Horizon cannot be cast to class ...ledger.StellarRpc"
  # (SepBeans.sep45Service, AP 4.5.0). So when SEP-45 is on the WHOLE AP — including the SEP-24
  # payment observer — runs against Soroban RPC. The AP's own reference config runs SEP-24 in
  # rpc mode, so observation still works; horizon_url is left for any horizon-only lookups.
  type: rpc
  rpc_url: ${SOROBAN_RPC_URL}` : `
  type: horizon`}

callback_api:
  base_url: http://business-server-${a.slug}:3000
  auth:
    type: none

platform_api:
  auth:
    type: none

app_logging:
  level: INFO
  stellar_level: INFO

sep1:
  enabled: true
  toml:
    type: file
    value: /config/stellar.toml

sep10:
  enabled: true
  home_domains:
    - ${a.homeDomain}
${SEP45_ENABLED ? `
# SEP-45 web auth for contract accounts (passkey smart wallets). Coexists with SEP-10 —
# wallets pick whichever matches their account type (G/M → SEP-10, C → SEP-45).
sep45:
  enabled: true
  web_auth_domain: ${a.homeDomain}
  web_auth_contract_id: ${SEP45_CONTRACT_ID}
  home_domains:
    - ${a.homeDomain}
  auth_timeout: 900
  jwt_timeout: 86400
` : ''}
sep12:
  enabled: true

sep24:
  enabled: true
  interactive_url:
    base_url: ${PUBLIC_SCHEME}://${a.homeDomain}/sep24/interactive
    jwt_expiration: 3600
  more_info_url:
    base_url: ${PUBLIC_SCHEME}://${a.homeDomain}${MORE_INFO_PATH}
    jwt_expiration: 3600

# SEP-6/31/38 enabled only to satisfy the AP bean requirements alongside SEP-24.
sep6:
  enabled: true
  features:
    account_creation: false
    claimable_balances: false
  more_info_url:
    base_url: ${PUBLIC_SCHEME}://${a.homeDomain}/sep6/transaction
    jwt_expiration: 3600

sep31:
  enabled: true
  payment_type: STRICT_SEND

sep38:
  enabled: true
  sep10_enforced: false
  auth_enforced: false

data:
  type: postgres
  server: db:5432
  database: ${a.database}
  flyway_enabled: true
  ddl_auto: update

events:
  enabled: false

assets:
  type: file
  value: /config/assets.yaml
`;
}

function stellarToml(a: AnchorConfigInput): string {
  const isExternal = IS_EXTERNAL_ASSET;
  const status = isExternal ? "live" : "test";
  const name = isExternal ? "USD Coin" : `${a.assetCode} (NordStern anchor)`;
  const desc = isExternal ? "Circle USD Coin on Stellar" : `Test asset issued by the ${a.slug} anchor`;
  const isAssetAnchored = isExternal ? "true" : "false";

  return `NETWORK_PASSPHRASE="${NETWORK_PASSPHRASE}"
TRANSFER_SERVER_SEP0024="${PUBLIC_SCHEME}://${a.homeDomain}/sep24"
WEB_AUTH_ENDPOINT="${PUBLIC_SCHEME}://${a.homeDomain}/auth"${SEP45_ENABLED ? `
WEB_AUTH_FOR_CONTRACTS_ENDPOINT="${PUBLIC_SCHEME}://${a.homeDomain}/sep45/auth"
WEB_AUTH_CONTRACT_ID="${SEP45_CONTRACT_ID}"` : ''}
SIGNING_KEY="${a.signingPublic}"

[DOCUMENTATION]
ORG_NAME="${a.orgName}"
ORG_URL="${PUBLIC_SCHEME}://${a.homeDomain}"
ORG_DESCRIPTION="NordStern-managed Stellar anchor (${a.slug})"

[[CURRENCIES]]
code="${a.assetCode}"
issuer="${a.assetIssuer}"
status="${status}"
name="${name}"
desc="${desc}"
is_asset_anchored=${isAssetAnchored}
anchor_asset_type="fiat"
display_decimals=2
`;
}

function assetsYaml(a: AnchorConfigInput): string {
  const isExternal = IS_EXTERNAL_ASSET;
  const decimals = isExternal ? 7 : 2;
  const withdrawEnabled = isExternal ? "false" : "true";

  return `items:
  - id: "stellar:${a.assetCode}:${a.assetIssuer}"
    distribution_account: "${a.distributionPublic}"
    significant_decimals: ${decimals}
    sep24:
      enabled: true
      deposit:
        enabled: true
        min_amount: 1
        max_amount: 1000000
        methods:
          - WIRE
      withdraw:
        enabled: ${withdrawEnabled}
        min_amount: 1
        max_amount: 1000000
        methods:
          - WIRE
  # Off-chain fiat leg. Registering iso4217:INR lets the business-server complete the
  # AP transaction with amount_in { asset: iso4217:INR } on deposit (and amount_out on
  # withdraw). Without it the settlement PATCH is rejected ("'iso4217:INR' is not a
  # supported asset") and the tx never reaches 'completed' despite the on-chain transfer
  # succeeding. SEP-31 stays disabled — this asset exists only so amounts validate.
  - id: "iso4217:INR"
    significant_decimals: 2
    sep31:
      enabled: false
      receive:
        min_amount: 1
        max_amount: 1000000
        methods:
          - WIRE
`;
}

/**
 * Render the three config files into ANCHOR_CONFIG_DIR/<slug>/ and return the
 * container-side directory path. The orchestrator maps this to the host path.
 */
/**
 * SEP-45 is advertised only if the configured web-auth contract actually exists (and is live) on-chain. After a testnet reset the
 * configured id is dead: advertising it would publish a login endpoint that always fails, so the anchor falls back to SEP-10 only
 * (loudly) until `infrastructure/testnet-contracts/ensure.mjs` redeploys it and SEP45_WEB_AUTH_CONTRACT_ID is updated.
 */
export async function sep45ContractLive(contractId: string = SEP45_CONTRACT_ID, rpcUrl: string = SOROBAN_RPC_URL, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!contractId) return false;
  try {
    const key = new Contract(contractId).getFootprint().toXDR('base64');
    const res = await fetchImpl(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLedgerEntries', params: { keys: [key] } }) });
    const j = (await res.json()) as { result?: { entries?: unknown[] | null } };
    return Array.isArray(j.result?.entries) && j.result!.entries!.length > 0;
  } catch { return false; }
}

export async function generateAnchorConfig(a: AnchorConfigInput): Promise<string> {
  SEP45_ENABLED = SEP45_CONFIGURED && (await sep45ContractLive());
  if (SEP45_CONFIGURED && !SEP45_ENABLED) console.error(`[config-gen] SEP-45 contract ${SEP45_CONTRACT_ID} is not live on-chain (testnet reset?): "${a.slug}" is provisioned SEP-10 only. Run infrastructure/testnet-contracts/ensure.mjs.`);
  const dir = path.join(ANCHOR_CONFIG_DIR, a.slug);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'anchor-platform.yaml'), anchorPlatformYaml(a));
  await writeFile(path.join(dir, 'stellar.toml'), stellarToml(a));
  await writeFile(path.join(dir, 'assets.yaml'), assetsYaml(a));
  return dir;
}
