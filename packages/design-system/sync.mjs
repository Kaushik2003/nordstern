// Copies the initial mark and the isometric drawings into every app. Each app installs and builds on its own (several inside their
// own Docker context), so they cannot import it from here. `--check` fails if a copy has drifted.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawings } from './iso/draw.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const read = (file) => readFileSync(join(here, file), 'utf8');

/** @type {Record<string, string | Buffer>} path from the repo root -> contents */
const out = {};
for (const dir of ['anchor-template/anchor-client', 'anchor-template/console', 'platform/shared-ui'])
  out[`${dir}/components/mark/index.tsx`] = read('mark/index.tsx');

// Isometric drawings: one component, plus the pictures each app uses.
for (const [dir, pub, names] of [
  ['anchor-template/anchor-client', 'anchor-template/anchor-client', ['bank', 'wallet', 'bank-small', 'coins-small', 'scene-wallet']],
  ['anchor-template/console', 'anchor-template/console', ['bank', 'network', 'bank-small', 'coins-small', 'scene-server']],
  ['platform/shared-ui', 'platform/founder-console', ['scene-server']],
  ['platform/shared-ui', 'platform/admin-console', ['scene-server']],
]) {
  out[`${dir}/components/iso/index.tsx`] = read('iso/index.tsx');
  for (const name of names) out[`${pub}/public/art/iso/${name}.svg`] = drawings[name];
}
// The website's pages open on close-ups of the same scene; the roadmap shows all of it.
for (const name of ['bank', 'server', 'wallet']) out[`apps/landing/public/site/iso/${name}.svg`] = drawings[`scene-${name}`];
out['apps/landing/public/site/iso/map.svg'] = drawings['scene-all'];
out['anchor-template/business-server/src/drawings.ts'] = '// Written by packages/design-system/sync.mjs. Edit packages/design-system/iso/draw.mjs.\n'
  + `export const BANK = ${JSON.stringify(drawings['bank-small'])};\nexport const WALLET = ${JSON.stringify(drawings['wallet-small'])};\n`;

// Stippled portraits for customer profiles.
for (const file of readdirSync(join(here, 'avatars')).filter((f) => /-[sl]\.png$/.test(f)))
  out[`anchor-template/anchor-client/public/art/avatars/${file}`] = readFileSync(join(here, 'avatars', file));

let drift = 0;
for (const [path, text] of Object.entries(out)) {
  const to = join(root, path);
  if (process.argv.includes('--check')) {
    if (!existsSync(to) || !readFileSync(to).equals(Buffer.from(text))) { console.error(`Out of date: ${path}`); drift++; }
    continue;
  }
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, text);
}
if (drift) process.exit(1);
console.log(process.argv.includes('--check') ? 'Every copy matches.' : 'Mark and drawings copied to every app.');
