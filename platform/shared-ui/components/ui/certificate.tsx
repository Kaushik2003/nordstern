'use client';

// Banknote-style engraving around an anchor's logo or initial, for the moment an anchor goes live.
// The line-work (waveField, outline, rail, band, rosette) is adapted from EngravedCertificate in ThreeUI
// Community, MIT, Copyright (c) 2026 Meng To. Licence text: shared-ui/THIRD_PARTY_NOTICES.md.
// Here it is plain canvas in NordStern ink: no iframe, no web fonts, no Three.js.

import * as React from 'react';
import { cn } from '../../lib/cn';

const TAU = Math.PI * 2;
const ink = (alpha: number) => `rgb(0 0 0 / ${alpha})`;
/** Sizes the canvas for the screen's pixel density and clears it. */
function prepare(canvas: HTMLCanvasElement, w: number, h: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  return ctx;
}

type Point = [x: number, y: number];
type RailPoint = [x: number, y: number, nx: number, ny: number];

function waveField(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.lineWidth = 0.5;
  ctx.strokeStyle = ink(0.09);
  ctx.beginPath();
  for (let i = 0; i * 6.2 - 3 < h + 6; i++) {
    const y0 = i * 6.2 - 3, ph = i * 0.44;
    for (let x = 0; x <= w + 7; x += 7) {
      const y = y0 + 3.3 * Math.sin(x * 0.0139 + ph) + 1.9 * Math.sin(x * 0.0327 - ph * 1.7) + 0.9 * Math.sin(x * 0.0715 + ph * 0.6);
      if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
  }
  ctx.stroke();
}

/** Points around a rounded rectangle, clockwise. */
function outline(x: number, y: number, w: number, h: number, r: number): Point[] {
  const pts: Point[] = [];
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 4));
    for (let i = 0; i < n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
  };
  const arc = (cx: number, cy: number, from: number) => {
    for (let i = 0; i < 8; i++) { const a = from + (i / 8) * (Math.PI / 2); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  };
  line(x + r, y, x + w - r, y); arc(x + w - r, y + r, -Math.PI / 2);
  line(x + w, y + r, x + w, y + h - r); arc(x + w - r, y + h - r, 0);
  line(x + w - r, y + h, x + r, y + h); arc(x + r, y + h - r, Math.PI / 2);
  line(x, y + h - r, x, y + r); arc(x + r, y + r, Math.PI);
  return pts;
}

/** The same path at even spacing, with the outward normal at each point. */
function rail(pts: Point[], count: number): { points: RailPoint[]; length: number } {
  const at = [0];
  for (let i = 1; i <= pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i % pts.length][0] - pts[i - 1][0], pts[i % pts.length][1] - pts[i - 1][1]));
  const length = at[pts.length];
  let j = 0;
  const points = Array.from({ length: count }, (_, i): RailPoint => {
    const target = (i / count) * length;
    while (j < pts.length - 1 && at[j + 1] < target) j++;
    const seg = at[j + 1] - at[j] || 1, u = (target - at[j]) / seg;
    const p = pts[j], q = pts[(j + 1) % pts.length];
    return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u, (q[1] - p[1]) / seg, -(q[0] - p[0]) / seg];
  });
  return { points, length };
}

function band(ctx: CanvasRenderingContext2D, r: RailPoint[], { amp, waves, strands, alpha, offset = 0 }: { amp: number; waves: number; strands: number; alpha: number; offset?: number }) {
  ctx.lineWidth = 0.5;
  ctx.strokeStyle = ink(alpha);
  ctx.beginPath();
  for (let k = 0; k < strands; k++) {
    for (let i = 0; i <= r.length; i++) {
      const p = r[i % r.length];
      const off = offset + amp * Math.sin(waves * ((i % r.length) / r.length) * TAU + (k / strands) * TAU);
      if (i) ctx.lineTo(p[0] + p[2] * off, p[1] + p[3] * off); else ctx.moveTo(p[0] + p[2] * off, p[1] + p[3] * off);
    }
  }
  ctx.stroke();
}

function drawPlate(canvas: HTMLCanvasElement) {
  const { clientWidth: w, clientHeight: h } = canvas;
  if (!w || !h) return;
  const ctx = prepare(canvas, w, h);
  waveField(ctx, w, h);
  const amp = 3.8, inset = 13;
  const length = 2 * (w + h - 4 * inset);
  const { points } = rail(outline(inset, inset, w - 2 * inset, h - 2 * inset, 7), Math.round(length / 1.6));
  band(ctx, points, { amp, waves: Math.round(length / 20), strands: 9, alpha: 0.36 });
  for (const [offset, alpha] of [[-amp - 2, 0.4], [amp + 2, 0.34]]) band(ctx, points, { amp: 0, waves: 0, strands: 1, alpha, offset });
}

/** A lathe-cut ring. `cut` from 0 to 1 is how many of its strands are engraved. */
function drawRing(canvas: HTMLCanvasElement, size: number, inner: number, cut: number) {
  const ctx = prepare(canvas, size, size);
  const c = size / 2, outer = c - 1;
  const A = (outer + inner) / 2, d = (outer - inner) / 2;
  const total = 46, n = Math.round(total * cut), turn = (1 - cut) * 0.9;
  ctx.lineWidth = 0.5;
  ctx.strokeStyle = ink(0.42);
  ctx.beginPath();
  for (let k = 0; k < n; k++) {
    const phi = turn + (k / total) * TAU * 0.76; // a full turn would fill the petals in
    for (let i = 0; i <= 420; i++) {
      const t = (i / 420) * TAU;
      const x = c + A * Math.cos(t) + d * Math.cos(11 * t + phi), y = c + A * Math.sin(t) - d * Math.sin(11 * t + phi);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
  }
  ctx.stroke();
}

const RING = 232, HOLE = 160;

/** The ring is engraved once, in about two seconds, then stays still. Reduced motion shows it finished. */
export function Certificate({ name, logoUrl, children, className }: { name: string; logoUrl?: string; children?: React.ReactNode; className?: string }) {
  const plate = React.useRef<HTMLCanvasElement>(null);
  const ring = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    const canvas = plate.current;
    if (!canvas) return;
    const watch = new ResizeObserver(() => drawPlate(canvas));
    watch.observe(canvas);
    return () => watch.disconnect();
  }, []);

  React.useEffect(() => {
    const canvas = ring.current;
    if (!canvas) return;
    const draw = (cut: number) => drawRing(canvas, RING, HOLE / 2, cut);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return draw(1);
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, (now - began) / 2200));
      draw(1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className={cn('relative flex flex-col items-center rounded-card border border-line bg-[#f2f2f0] px-8 py-10 text-center', className)}>
      <canvas ref={plate} aria-hidden className="pointer-events-none absolute inset-0 size-full rounded-[inherit]" />
      <div aria-hidden className="relative grid place-items-center" style={{ width: RING, height: RING }}>
        <canvas ref={ring} className="absolute inset-0" style={{ width: RING, height: RING }} />
        {logoUrl
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={logoUrl} alt="" className="relative size-24 object-contain" />
          : <span className="relative text-[84px] font-semibold leading-none tracking-[-0.03em] text-action">{Array.from(name.trim())[0]?.toUpperCase()}</span>}
      </div>
      {children && <div className="relative mt-5 max-w-full">{children}</div>}
    </div>
  );
}
