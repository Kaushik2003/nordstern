'use client';

import { useEffect, useRef, useState } from 'react';
import { inr } from '@/lib/format';

interface Day { date: string; inflow: string; outflow: string }
type Key = 'inflow' | 'outflow';
const H = 248, TOP = 10; // plot height, and the space kept above the highest gridline, in px
const DOT = 2; // one printed dot, in px
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]; // the same 4x4 screen the prints use
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const compact = (v: number) => `₹${new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(v)}`;

/** A round axis maximum, so the gridlines read as whole amounts. */
function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
  return (([1, 2, 4, 5, 10] as const).find((m) => m * p >= v) ?? 10) * p;
}

/** A line through every day that never rises above or falls below the days on either side of it. */
export function through(v: number[]): (t: number) => number {
  const step = v.slice(1).map((n, i) => n - v[i]);
  const lean = v.map((_, i) => {
    const a = step[i - 1], b = step[i];
    return a === undefined || b === undefined || a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (t) => {
    const i = Math.min(Math.max(Math.floor(t), 0), v.length - 2), u = t - i;
    if (i < 0) return v[0] ?? 0;
    return v[i] * (1 + 2 * u) * (1 - u) ** 2 + lean[i] * u * (1 - u) ** 2 + v[i + 1] * u * u * (3 - 2 * u) + lean[i + 1] * u * u * (u - 1);
  };
}

/** Rupees per day: collected in black, paid out in violet, on one scale. The same figures sit in a table. */
export function FlowChart({ series }: { series: Day[] }) {
  const [at, setAt] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const plot = useRef<HTMLDivElement>(null);
  const dots = useRef<HTMLCanvasElement>(null);

  const values = (key: Key) => series.map((d) => Number(d[key]));
  const sum = (key: Key) => values(key).reduce((n, v) => n + v, 0);
  const max = niceMax(Math.max(0, ...values('inflow'), ...values('outflow')));
  const quiet = !series.some((d) => Number(d.inflow) || Number(d.outflow));
  const x = (i: number) => (series.length > 1 ? (i / (series.length - 1)) * width : width / 2);
  const y = (v: number) => TOP + (1 - v / max) * (H - TOP);
  const key = JSON.stringify(series);

  useEffect(() => {
    if (!plot.current) return;
    const watch = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    watch.observe(plot.current);
    return () => watch.disconnect();
  }, [quiet]);

  // The ground under each line is printed in dots that thin out toward zero.
  useEffect(() => {
    const ctx = dots.current?.getContext('2d');
    if (!ctx || !width) return;
    const cols = Math.ceil(width / DOT), rows = Math.ceil(H / DOT);
    ctx.canvas.width = cols; ctx.canvas.height = rows;
    const style = getComputedStyle(ctx.canvas);
    for (const [k, ink, strength] of [['inflow', '--color-ink', .52], ['outflow', '--color-brand-600', .8]] as const) {
      const line = through(values(k));
      ctx.fillStyle = style.getPropertyValue(ink);
      for (let c = 0; c < cols; c++) {
        const top = y(line((c / cols) * (series.length - 1))) / DOT;
        for (let r = Math.ceil(top); r < rows; r++) {
          const density = strength * (1 - (r - top) / (rows - top)) ** 1.3;
          if (density + BAYER[(r % 4) * 4 + (c % 4)] / 16 < 1) continue;
          ctx.fillRect(c, r, 1, 1);
        }
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, key]);

  if (quiet) return <p className="py-6 text-sm text-subtle">No settled transactions in the last 14 days. Daily totals will show here after the first one.</p>;

  const trace = (k: Key) => {
    const line = through(values(k)), n = Math.max(2, Math.round(width / 3));
    return Array.from({ length: n + 1 }, (_, i) => `${i ? 'L' : 'M'}${((i / n) * width).toFixed(1)} ${y(line((i / n) * (series.length - 1))).toFixed(1)}`).join('');
  };
  const shown = at == null ? null : series[at];
  const marks = [max, max / 2, 0];
  const label = (i: number) => (series.length - 1 - i) % 4 === 1 || series.length < 6;

  return (
    <div>
      <dl className="mb-7 flex flex-wrap items-end gap-x-12 gap-y-4">
        {([['inflow', 'Collected', 'bg-ink'], ['outflow', 'Paid out', 'bg-brand-600']] as const).map(([k, name, ink]) => (
          <div key={k}><dt className="flex items-center gap-2 text-sm text-subtle"><span aria-hidden className={`h-0.5 w-4 ${ink}`} />{name}</dt>
            <dd className="mt-1 text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{inr(shown ? shown[k] : sum(k))}</dd></div>))}
        <div className="text-sm text-subtle sm:ml-auto" aria-live="polite">{shown ? day(shown.date) : `Last ${series.length} days, UTC`}</div>
      </dl>
      <div ref={plot} className="relative ml-12" style={{ height: H }} onPointerLeave={() => setAt(null)}>
        {marks.map((v) => <span key={v} aria-hidden className={`absolute inset-x-0 h-px ${v ? 'bg-line' : 'bg-ink'}`} style={{ top: y(v) }} />)}
        <div className="flow-print absolute inset-0">
          <canvas ref={dots} aria-hidden className="absolute inset-0 size-full" style={{ imageRendering: 'pixelated' }} />
          {width > 0 && <svg aria-hidden width={width} height={H} className="absolute inset-0 overflow-visible" fill="none" strokeLinejoin="round">
            <path d={trace('inflow')} stroke="var(--color-ink)" strokeWidth="2" />
            <path d={trace('outflow')} stroke="var(--color-brand-600)" strokeWidth="2" />
          </svg>}
        </div>
        {marks.slice(0, 2).map((v) => <span key={v} aria-hidden className="absolute -left-12 text-[13px] leading-none text-subtle tabular-nums" style={{ top: y(v) - 6 }}>{compact(v)}</span>)}
        {shown && at != null && <div aria-hidden className="pointer-events-none">
          <span className="absolute bottom-0 w-px bg-ink" style={{ left: x(at), top: TOP }} />
          {([['inflow', 'bg-ink'], ['outflow', 'bg-brand-600']] as const).map(([k, ink]) => <span key={k} className={`absolute size-[11px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper ${ink}`} style={{ left: x(at), top: y(Number(shown[k])) }} />)}
        </div>}
        {width > 0 && series.map((d, i) => { const w = width / Math.max(1, series.length - 1); return (
          <button key={d.date} type="button" onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)}
            aria-label={`${day(d.date)}: collected ${inr(d.inflow)}, paid out ${inr(d.outflow)}`}
            className="absolute inset-y-0 !min-h-0 outline-none" style={{ left: Math.max(0, x(i) - w / 2), width: i && i < series.length - 1 ? w : w / 2 }} />); })}
      </div>
      <div aria-hidden className="relative ml-12 mt-2.5 h-5 text-[13px] text-subtle">
        {width > 0 && series.map((d, i) => label(i) || at === i ? <span key={d.date} className={`absolute -translate-x-1/2 whitespace-nowrap ${at === i ? 'z-10 bg-paper px-1.5 font-semibold text-ink' : ''}`} style={{ left: Math.min(Math.max(x(i), 20), width - 20) }}>{day(d.date)}</span> : null)}
      </div>
      <details className="mt-5 text-sm">
        <summary className="w-fit cursor-pointer text-brand-700 underline-offset-4 hover:underline">Show as a table</summary>
        <div className="mt-3 max-h-64 overflow-auto"><table className="w-full"><thead className="text-left text-[13px] text-subtle"><tr><th className="py-1.5 font-medium">Day</th><th className="text-right font-medium">Collected</th><th className="text-right font-medium">Paid out</th></tr></thead>
          <tbody>{series.map((d) => <tr key={d.date} className="border-t border-line"><td className="py-1.5">{day(d.date)}</td><td className="text-right">{inr(d.inflow)}</td><td className="text-right">{inr(d.outflow)}</td></tr>)}</tbody></table></div>
      </details>
    </div>
  );
}
