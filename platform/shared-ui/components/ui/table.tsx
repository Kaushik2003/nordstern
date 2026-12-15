'use client';

import * as React from 'react';
import { cn } from '../../lib/cn';

// Ledger table. On a phone each row becomes a small two-column record (`.ledger` in the theme CSS), so nothing
// is cut off at the edge. Every cell then carries its column name, read from the head here.
export function Table({ className, ...p }: React.HTMLAttributes<HTMLTableElement>) {
  const ref = React.useRef<HTMLTableElement>(null);
  React.useEffect(() => {
    const t = ref.current;
    const names = Array.from(t?.tHead?.rows[0]?.cells ?? [], (c) => c.textContent ?? '');
    for (const row of t?.tBodies[0]?.rows ?? []) Array.from(row.cells).forEach((c, i) => { if (c.dataset.label !== names[i]) c.dataset.label = names[i] ?? ''; });
  });
  return <div className="relative -mx-3 overflow-x-auto px-3"><table ref={ref} className={cn('ledger w-full text-sm', className)} {...p} /></div>;
}
export const THead = (p: React.HTMLAttributes<HTMLTableSectionElement>) => <thead className="text-left text-[13px] text-subtle" {...p} />;
export const TBody = (p: React.HTMLAttributes<HTMLTableSectionElement>) => <tbody {...p} />;
export const TR = ({ className, ...p }: React.HTMLAttributes<HTMLTableRowElement>) => (
  <tr className={cn('border-t border-line first:border-t-0 [thead_&]:border-t-0', className)} {...p} />
);
export const TH = ({ className, ...p }: React.ThHTMLAttributes<HTMLTableCellElement>) => (
  <th scope="col" className={cn('whitespace-nowrap border-b border-line px-3 py-2.5 font-medium first:pl-0 last:pr-0', className)} {...p} />
);
export const TD = ({ className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={cn('whitespace-nowrap px-3 py-3 first:pl-0 last:pr-0', className)} {...p} />
);
/** Right-aligned figures line up by digit. */
export const TNum = ({ className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => <TD className={cn('text-right', className)} {...p} />;

/** The button that opens a row. The whole row is clickable; this makes it reachable by keyboard. */
export const RowButton = ({ className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className={cn('rounded text-left font-medium text-ink', className)} {...p} />
);
export const rowClass = (active?: boolean) => cn('cursor-pointer transition-colors duration-100', active ? 'bg-brand-100 shadow-[-12px_0_0_var(--color-brand-100),12px_0_0_var(--color-brand-100)]' : 'hover:bg-surface hover:shadow-[-12px_0_0_var(--color-surface),12px_0_0_var(--color-surface)]');
