import QRCode from 'qrcode';

/**
 * A payment QR code in the anchor's two inks: rounded squares, rounded corner marks, four squares of
 * quiet zone. Both inks keep more than 9:1 contrast on white, so any scanner reads it.
 */
export function qrSvg(text: string, inks = { left: '#000000', right: '#45278f' }): string {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  const corners = [[0, 0], [n - 7, 0], [0, n - 7]];
  const inCorner = (x: number, y: number) => corners.some(([a, b]) => x >= a && x < a + 7 && y >= b && y < b + 7);
  const box = (x: number, y: number, size: number, r: number) =>
    `M${x + r} ${y}h${size - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${size - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${size - 2 * r}a${r} ${r} 0 0 1 -${r} -${r}v-${size - 2 * r}a${r} ${r} 0 0 1 ${r} -${r}z`;
  const halves = { left: '', right: '' };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (modules.get(y, x) && !inCorner(x, y)) halves[x < n / 2 ? 'left' : 'right'] += box(x + 0.04, y + 0.04, 0.92, 0.2);
    }
  }
  for (const [x, y] of corners) halves[x < n / 2 ? 'left' : 'right'] += box(x, y, 7, 1.7) + box(x + 1, y + 1, 5, 0.9) + box(x + 2, y + 2, 3, 0.7);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${n + 8} ${n + 8}" fill-rule="evenodd"><path fill="#fff" d="M-4-4h${n + 8}v${n + 8}h-${n + 8}z"/><path fill="${inks.left}" d="${halves.left}"/><path fill="${inks.right}" d="${halves.right}"/></svg>`;
}

export const qrDataUri = (text: string) => `data:image/svg+xml;base64,${Buffer.from(qrSvg(text)).toString('base64')}`;
