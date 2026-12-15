// Copied here by packages/design-system/sync.mjs. Edit the original in packages/design-system/iso.

const SIZE = { bank: [-118, -164, 236, 220], network: [-108, -90, 216, 142], wallet: [-90, -164, 180, 207] } as const;
export type Place = keyof typeof SIZE;

// The isometric grid the drawings are set on, as on a blueprint: lines at the drawings' own slope (.46).
const GRID = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='22.08'%3E%3Cpath d='M0 0L48 22.08M0 22.08L48 0' stroke='%2345278f' stroke-opacity='.11' fill='none'/%3E%3C/svg%3E")`;
/** Put on the box behind a large drawing (sign-in panels), so it reads as a plan. */
export const blueprint = { backgroundImage: GRID, backgroundSize: '48px 22.08px', backgroundPosition: 'center' } as const;

/**
 * A close-up of the whole system (`scene-*.svg`): `part` in the middle, its roads and neighbours fading out at the edges,
 * so the screen reads as zoomed in on one connected architecture. Moves on its own; still for reduced motion.
 */
export function Scene({ part, className }: { part: 'server' | 'wallet'; className?: string }) {
  const fade = 'linear-gradient(90deg,#0000,#000 16%,#000 84%,#0000),linear-gradient(#0000,#000 16%,#000 84%,#0000)';
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/art/iso/scene-${part}.svg`} alt="" className={className} style={{ maskImage: fade, WebkitMaskImage: fade, maskComposite: 'intersect', WebkitMaskComposite: 'source-in' }} />;
}

/** A small drawing beside words that already say the same thing. */
export function Drawing({ name, size = 44, className }: { name: 'bank-small' | 'coins-small' | 'wallet-small'; size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/art/iso/${name}.svg`} alt="" width={size} height={size} className={className} style={{ width: size, height: size, flex: 'none', objectFit: 'contain' }} />;
}

/**
 * Where the money leaves from and where it arrives, as on the landing page's map. `sent` and `arrived`
 * run from 0 to 1. A side nothing has reached is faint; a marker travels only while funds are between
 * the two. Put the amounts and states in words under it.
 */
export function Journey({ from, to, sent, arrived, stopped, className }: { from: Place; to: Place; sent: number; arrived: number; stopped?: boolean; className?: string }) {
  const Y = 130, A = 112, B = 372, K = 0.8;
  const road = `M${A} ${Y}l62 28.5H${B - 62}L${B} ${Y}`;
  const moving = sent === 1 && arrived < 1 && !stopped;
  const money = from === 'bank';
  const place = (name: Place, x: number, reached: boolean) => {
    const [l, t, w, h] = SIZE[name];
    return <image href={`/art/iso/${name}.svg`} x={x + l * K} y={Y + t * K} width={w * K} height={h * K} opacity={reached && !stopped ? 1 : 0.5} />;
  };
  return (
    <svg viewBox="0 0 480 178" aria-hidden className={className} fill="none">
      <style>{`.iso-marker{offset-path:path('${road}');offset-distance:50%;offset-rotate:0deg}@media (prefers-reduced-motion:no-preference){.iso-marker{animation:iso-travel 3.2s linear infinite}}@keyframes iso-travel{from{offset-distance:24%}to{offset-distance:76%}}`}</style>
      {[-8, -4, 0, 4, 8].map((y) => <path key={y} d={road} transform={`translate(0 ${y})`} stroke="#a697e3" strokeWidth="1.1" />)}
      {(moving || arrived === 1) && <path d={road} stroke={money ? '#000000' : '#6842c6'} strokeWidth="3" opacity=".65" />}
      {place(from, A, sent > 0)}
      {place(to, B, arrived > 0)}
      {moving && <g className="iso-marker" fill={money ? '#000000' : '#6842c6'} stroke="#fff" strokeWidth="2">{money ? <circle r="8" /> : <rect x="-7" y="-7" width="14" height="14" rx="2" />}</g>}
    </svg>
  );
}
