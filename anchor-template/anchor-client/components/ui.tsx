import * as React from 'react';
import { cn } from '@/lib/cn';
import type { Tone } from '@/lib/phase';

// ── Button ────────────────────────────────────────────────────────────────────
type Variant = 'primary' | 'outline' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'block';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-action text-white hover:bg-action-hover',
  outline: 'border border-line-strong bg-canvas text-ink hover:bg-surface',
  ghost: 'text-muted hover:bg-surface hover:text-ink',
  danger: 'bg-danger text-white hover:brightness-90',
};
const SIZE: Record<Size, string> = { sm: 'h-10 px-3.5 text-sm', md: 'h-11 px-4 text-sm', block: 'h-12 w-full px-6 text-[15px]' };

/** Class string, for links that should look like buttons. */
export const buttonClass = (variant: Variant = 'primary', size: Size = 'md', className?: string) =>
  cn('inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-semibold transition-colors duration-150 disabled:pointer-events-none disabled:opacity-45', VARIANT[variant], SIZE[size], className);

export function Button({ variant, size, className, busy, children, disabled, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; busy?: boolean }) {
  return (
    <button className={buttonClass(variant, size, className)} disabled={disabled || busy} aria-busy={busy || undefined} {...p}>
      {busy && <Spinner className="size-4" />}{children}
    </button>
  );
}

// ── Status ────────────────────────────────────────────────────────────────────
// Same marks as the consoles: solid is finished, half is waiting on someone, violet is moving, a ring is idle.
const MARK: Record<Tone, string> = {
  neutral: 'border-[1.5px] border-muted', success: 'bg-ink', info: 'bg-brand-600', danger: 'bg-danger',
  warning: 'border-[1.5px] border-ink bg-[linear-gradient(90deg,var(--color-ink)_50%,transparent_50%)]',
};
export const Badge = ({ tone = 'neutral', className, children, ...p }: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) => (
  <span className={cn('inline-flex items-center gap-2 whitespace-nowrap text-[13px] font-medium', tone === 'danger' ? 'text-danger' : tone === 'neutral' ? 'text-muted' : 'text-ink', className)} {...p}>
    <span aria-hidden className={cn('size-2 shrink-0 rounded-full', MARK[tone])} />{children}
  </span>
);
const EDGE: Record<Tone, string> = { neutral: 'border-line-strong text-muted', success: 'border-ink', info: 'border-brand-600', warning: 'border-ink', danger: 'border-danger text-danger' };

/** Inline message. Errors are announced immediately; everything else politely. */
export const Notice = ({ tone = 'info', className, ...p }: React.HTMLAttributes<HTMLDivElement> & { tone?: Tone }) => (
  <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-md border bg-canvas px-4 py-3 text-sm leading-relaxed', EDGE[tone], className)} {...p} />
);

// ── Form ──────────────────────────────────────────────────────────────────────
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn('field', className)} {...p} />
));
Input.displayName = 'Input';

export const Field = ({ label, hint, className, children }: { label: string; hint?: React.ReactNode; className?: string; children: React.ReactNode }) => (
  <label className={cn('block text-sm font-medium text-ink', className)}>
    <span className="mb-1.5 block">{label}</span>
    {children}
    {hint && <span className="mt-1.5 block text-[13px] font-normal text-muted">{hint}</span>}
  </label>
);

// ── Surfaces and loading ──────────────────────────────────────────────────────
export const Panel = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('rounded-card border border-line bg-canvas', className)} {...p} />
);

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('skeleton', className)} />;

export const Spinner = ({ className }: { className?: string }) => (
  <svg className={cn('animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden>
    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.2" />
    <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

export function EmptyState({ title, desc, action, className }: { title: string; desc: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('py-10', className)}>
      <p className="text-base font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-[46ch] text-sm leading-relaxed text-muted">{desc}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
