import { generateAnchorConfig } from '/tmp/ci/anchor-service/control-plane/src/config-gen.ts';
import { readFileSync } from 'node:fs';
const env = Object.fromEntries(readFileSync('/tmp/p0/.env.testnet','utf8').split('\n').filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1).replace(/^"|"$/g,'')]}));
const dir = await generateAnchorConfig({ slug: 'p0', homeDomain: 'localhost:8080', database: 'anchordb_p0', assetCode: env.ASSET_CODE, assetIssuer: env.ASSET_ISSUER_PUBLIC, distributionPublic: env.DISTRIBUTION_PUBLIC, signingPublic: env.SIGNING_PUBLIC, orgName: 'P0' });
console.log('wrote', dir);
