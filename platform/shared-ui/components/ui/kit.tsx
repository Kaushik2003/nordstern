'use client';

// The layout vocabulary shared by the founder and admin consoles. Pages are built from these, so spacing, headings, forms and
// confirmations look and behave the same on every screen.

import * as React from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Button, type ButtonProps } from './button';
import { Skeleton } from './skeleton';

export function PageHeader({ title, desc, children }: { title: string; desc?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.032em] sm:text-[34px]">{title}</h1>
        {desc && <p className="mt-1 max-w-[70ch] text-[15px] leading-relaxed text-subtle">{desc}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

/** A ruled part of the page. It sits straight on the ivory, under one black rule. `flush` drops the gap above a table or list. */
export function Section({ title, desc, action, flush, className, children }: { title?: React.ReactNode; desc?: React.ReactNode; action?: React.ReactNode; flush?: boolean; className?: string; children?: React.ReactNode }) {
  return (
    <section className={cn('border-t border-ink', className)}>
      {title && (
        <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3.5', flush ? 'pb-2' : 'pb-1')}>
          <div className="min-w-0"><h2 className="text-[17px] font-semibold tracking-[-0.018em]">{title}</h2>{desc && <p className="mt-0.5 max-w-[75ch] text-sm leading-relaxed text-subtle">{desc}</p>}</div>
          {action}
        </div>
      )}
      <div className={flush ? '' : title ? 'pt-3' : 'pt-5'}>{children}</div>
    </section>
  );
}

/**
 * The black plate at the top of an overview: the one figure the page is about, large. One per console,
 * on its first screen only.
 */
export function InkPanel({ label, value, unit, loading, figures, children }: { label: React.ReactNode; value: React.ReactNode; unit?: string; loading?: boolean; figures?: { label: string; value: React.ReactNode }[]; children?: React.ReactNode }) {
  return (
    <section className="relative isolate mb-12 overflow-hidden rounded-card bg-noir text-white">
      <div className="px-6 pb-6 pt-5 sm:px-9 sm:pb-8 sm:pt-9">
        <h2 className="text-[15px] font-normal text-white/75">{label}</h2>
        <p className="mt-2 text-[clamp(2.75rem,6.4vw,5rem)] font-semibold leading-none tracking-[-0.045em] tabular-nums">{loading ? <span className="text-white/30">—</span> : value}{unit && <span className="ml-3 text-[.32em] font-medium tracking-normal text-brand">{unit}</span>}</p>
        {children}
        {figures && <dl className="mt-10 flex flex-wrap gap-x-10 gap-y-5 sm:mt-14">{figures.map((f) => <div key={f.label}><dt className="text-[13px] text-white/75">{f.label}</dt><dd className="mt-1 text-lg font-semibold tracking-[-0.015em] tabular-nums">{loading ? '—' : f.value}</dd></div>)}</dl>}
      </div>
    </section>
  );
}

export const Rows = ({ className, children }: { className?: string; children: React.ReactNode }) => <dl className={cn('divide-y divide-line', className)}>{children}</dl>;
export const Row = ({ label, hint, loading, children }: { label: React.ReactNode; hint?: React.ReactNode; loading?: boolean; children?: React.ReactNode }) => (
  <div className="flex items-baseline justify-between gap-5 py-2.5 text-sm first:pt-0 last:pb-0">
    <dt className="shrink-0 text-subtle">{label}{hint && <span className="block text-[13px]">{hint}</span>}</dt>
    <dd className="min-w-0 break-words text-right font-medium">{loading ? <Skeleton className="h-4 w-20" /> : children ?? '—'}</dd>
  </div>
);

const NOTICE = { success: 'border-ink text-ink', warning: 'border-ink text-ink', danger: 'border-danger text-danger', info: 'border-brand-600 text-ink', neutral: 'border-line-strong text-subtle' };
export const Notice = ({ tone = 'neutral', className, ...p }: React.HTMLAttributes<HTMLDivElement> & { tone?: keyof typeof NOTICE }) => (
  <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-md border bg-canvas px-4 py-3 text-sm leading-relaxed', NOTICE[tone], className)} {...p} />
);

export const errorText = (e: unknown, fallback: string) => e instanceof Error && e.message ? e.message : fallback;

/** A failed load says so and offers the retry; it never looks like an empty list. */
export const LoadError = ({ what, retry }: { what: string; retry: () => void }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 py-5 text-sm"><p role="alert" className="text-danger">We could not load {what}.</p><Button variant="outline" size="sm" onClick={retry}>Try again</Button></div>
);
export const Empty = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="py-9"><p className="font-semibold">{title}</p>{children && <div className="mt-1 max-w-[60ch] text-sm leading-relaxed text-subtle">{children}</div>}</div>
);

/** Filter tabs. One choice is always active. */
export function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { key: T; label: string; count?: number }[] }) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full flex-wrap gap-x-5 gap-y-0.5">
      {options.map((o) => (
        <button key={o.key} type="button" aria-pressed={value === o.key} onClick={() => onChange(o.key)}
          className={cn('h-9 whitespace-nowrap border-b-2 text-sm transition-colors duration-150', value === o.key ? 'border-ink font-semibold text-ink' : 'border-transparent font-medium text-subtle hover:text-ink')}>
          {o.label}{o.count != null && <span className="ml-1.5 font-normal text-subtle">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ── Forms ─────────────────────────────────────────────────────────────────────
export const control = 'h-10 w-full rounded-md border border-line-strong bg-canvas px-3 text-sm text-ink transition-colors hover:border-subtle/60 placeholder:text-subtle disabled:bg-surface disabled:text-subtle';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} className={cn(control, className)} {...p} />);
Input.displayName = 'Input';
export const Select = ({ className, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) => <select className={cn(control, 'pr-8', className)} {...p} />;

export function Field({ label, hint, unit, error, optional, className, children }: { label: React.ReactNode; hint?: React.ReactNode; unit?: string; error?: string; optional?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1.5 block text-sm font-medium">{label}{optional && <span className="font-normal text-subtle"> (optional)</span>}</span>
      {unit
        ? <span className="flex h-10 items-center rounded-md border border-line-strong bg-canvas pr-3 focus-within:outline-2 focus-within:outline-brand-700 [&>input]:border-0 [&>input]:bg-transparent [&>input]:outline-none">{children}<span className="shrink-0 whitespace-nowrap text-sm text-subtle">{unit}</span></span>
        : children}
      {error ? <span role="alert" className="mt-1.5 block text-[13px] leading-snug text-danger">{error}</span> : hint && <span className="mt-1.5 block text-[13px] leading-snug text-subtle">{hint}</span>}
    </label>
  );
}

export function SearchField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative block w-full max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
      <input type="search" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cn(control, '!pl-9')} />
    </label>
  );
}

// ── Dialogs ───────────────────────────────────────────────────────────────────
// Native <dialog>: focus is trapped and restored, Escape closes, and the page behind is inert.
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const id = React.useId();
  React.useLayoutEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); if (e.target === ref.current) onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className="m-auto w-[min(460px,calc(100vw-32px))] rounded-card bg-canvas p-0 text-ink shadow-[0_24px_60px_-20px_rgb(19_46_42/.35)] backdrop:bg-noir/40 open:animate-[fade-in_.18s_ease-out]">
      <div className="p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id={id} className="text-lg font-semibold tracking-[-0.012em]">{title}</h2>
          <Button variant="ghost" size="icon" aria-label="Close" className="-m-1.5" onClick={onClose}><X className="size-[18px]" /></Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export const DialogActions = ({ children }: { children: React.ReactNode }) => <div className="mt-6 flex flex-wrap justify-end gap-2">{children}</div>;

/** A button whose action is confirmed first. The dialog states the consequence and repeats the verb. */
export function ConfirmButton({ title, body, confirm, onConfirm, confirmVariant, children, ...p }: Omit<ButtonProps, 'title'> & { title: string; body: React.ReactNode; confirm: string; onConfirm: () => void; confirmVariant?: ButtonProps['variant'] }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button {...p} onClick={() => setOpen(true)}>{children}</Button>
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <div className="text-[15px] leading-relaxed text-subtle">{body}</div>
          <DialogActions>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant={confirmVariant ?? (p.variant === 'destructive' ? 'destructive' : 'default')} onClick={() => { setOpen(false); onConfirm(); }}>{confirm}</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}

export const Mono = ({ className, ...p }: React.HTMLAttributes<HTMLSpanElement>) => <span className={cn('font-mono text-[13px]', className)} {...p} />;

/** A checkbox or radio with a description, as one large target. Pass react-hook-form's register() straight in. */
export const Choice = React.forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, 'title'> & { title: React.ReactNode; desc?: React.ReactNode; type: 'radio' | 'checkbox' }>(
  ({ title, desc, className, ...p }, ref) => (
    <label className={cn('flex cursor-pointer items-start gap-3 rounded-md border border-line-strong bg-canvas px-4 py-3 text-sm transition-colors duration-150 hover:bg-surface has-checked:border-brand-700 has-checked:bg-brand-50 has-disabled:cursor-not-allowed has-disabled:opacity-60', className)}>
      <input ref={ref} className="mt-0.5 size-4 shrink-0" {...p} />
      <span><span className="block font-medium">{title}</span>{desc && <span className="mt-0.5 block text-[13px] leading-snug text-subtle">{desc}</span>}</span>
    </label>
  ),
);
Choice.displayName = 'Choice';
