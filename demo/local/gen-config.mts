// Renders the anchor's Anchor Platform config with NordStern's REAL provisioner code (control-plane/src/config-gen.ts).
// usage (from anchor-service/control-plane): ANCHOR_CONFIG_DIR=<out> SEP45_WEB_AUTH_CONTRACT_ID=<id> npx tsx ../../demo/local/gen-config.mts <path/to/.env.testnet>
import { generateAnchorConfig } from '../../anchor-service/control-plane/src/config-gen.ts';
import { readFileSync } from 'node:fs';
const file = process.argv[2];
const env = Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => {
  const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')];
}));
const dir = await generateAnchorConfig({
  slug: 'demo', homeDomain: 'localhost:9000', database: 'anchordb_demo',
  assetCode: env.ASSET_CODE, assetIssuer: env.ASSET_ISSUER_PUBLIC,
  distributionPublic: env.DISTRIBUTION_PUBLIC, signingPublic: env.SIGNING_PUBLIC, orgName: 'NordStern Demo Anchor',
});
console.log('wrote', dir);
