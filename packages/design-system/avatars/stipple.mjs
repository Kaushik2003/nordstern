// Prints the eight busts in sheet.png as stippled avatars: black dots, a few violet, on the plate colour.
// Same 4x4 ordered dither as print/print.js. Run only when the sheet or a crop changes; it needs `sharp`:
//   node packages/design-system/avatars/stipple.mjs    then    node packages/design-system/sync.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const sharp = createRequire(process.env.SHARP_FROM ?? import.meta.url)('sharp');
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const PLATE = [248, 246, 234], INK = [0, 0, 0], VIOLET = [107, 70, 209];

// name: [centre x, centre y, half side] of a square around the face, in sheet pixels.
export const BUSTS = {
  curls: [186, 176, 172], helen: [588, 190, 176], elder: [960, 200, 182], braid: [1344, 182, 172],
  athena: [186, 688, 186], laurel: [572, 690, 180], veil: [954, 690, 182], senator: [1354, 690, 172],
};
// Dots across: each size is shown at half that many CSS pixels, so a dot is one pixel on a sharp screen.
const SIZES = { s: 64, l: 128 };
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

for (const [name, [cx, cy, r]] of Object.entries(BUSTS)) for (const [key, n] of Object.entries(SIZES)) {
  const half = key === 's' ? Math.round(r * 0.94) : Math.round(r * 1.1), pad = 200;
  const side = half * 2;
  // Pad first so a crop may run past the sheet.
  const padded = await sharp(join(here, 'sheet.png')).flatten({ background: '#fff' }).extend({ top: pad, bottom: pad, left: pad, right: pad, background: '#fff' }).toBuffer();
  const px = await sharp(padded).extract({ left: cx - half + pad, top: cy - half + pad, width: side, height: side })
    .resize(n, n, { kernel: 'lanczos3' }).greyscale().normalise({ lower: 2, upper: 98 }).sharpen({ sigma: 1, m1: 1.4, m2: 2.4 }).raw().toBuffer();
  const out = Buffer.alloc(n * n * 3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, light = px[i] / 255;
    const density = light > 0.965 ? 0 : Math.pow(1 - light, 1.15) * 1.02;
    const on = density + BAYER[(y % 4) * 4 + (x % 4)] / 16 >= 1;
    const ink = !on ? PLATE : hash(x, y) > 0.97 ? VIOLET : INK;
    out.set(ink, i * 3);
  }
  await sharp(out, { raw: { width: n, height: n, channels: 3 } }).png({ palette: true, colours: 4, compressionLevel: 9 }).toFile(join(here, `${name}-${key}.png`));
}
