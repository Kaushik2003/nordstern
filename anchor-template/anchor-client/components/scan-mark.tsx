// A real QR code ("Point the camera at a code"), one base-36 number per row, drawn in the product's style.
const ROWS = 'jvukf a5a2p ejd5p ekq59 ekfod a7a69 jvfy7 27ls ax5o9 jqek4 dy6qs 8k5np fl9eu bv6sc 2zqfc 4fdjq i24n1 2crf jvuxo a6ja7 ekqno ejug3 ej75a a6e12 jwb1b'.split(' ').map((row) => parseInt(row, 36).toString(2).padStart(25, '0'));
const CORNERS = [[0, 0], [18, 0], [0, 18]] as const;
const inCorner = (x: number, y: number) => CORNERS.some(([a, b]) => x >= a && x < a + 7 && y >= b && y < b + 7);

export function ScanMark() {
  return (
    <svg viewBox="0 0 25 25" width="132" height="132" fill="currentColor" aria-hidden>
      {ROWS.flatMap((row, y) => [...row].map((bit, x) => (bit === '1' && !inCorner(x, y)
        ? <rect key={`${x}-${y}`} x={x + 0.06} y={y + 0.06} width=".88" height=".88" rx=".22" opacity={x < 12.5 ? 1 : 0.62} /> : null)))}
      {CORNERS.map(([x, y]) => (
        <g key={`${x}-${y}`} opacity={x ? 0.62 : 1}>
          <rect x={x + 0.5} y={y + 0.5} width="6" height="6" rx="1.4" fill="none" stroke="currentColor" />
          <rect x={x + 2} y={y + 2} width="3" height="3" rx=".7" />
        </g>
      ))}
    </svg>
  );
}
