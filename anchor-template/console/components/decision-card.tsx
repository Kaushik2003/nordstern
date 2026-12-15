'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

/** One item a person has to rule on: what happened, the facts, then the form on request. */
export function DecisionCard({ badge, title, why, facts, action, children }: {
  badge: React.ReactNode; title: React.ReactNode; why: string; facts: [string, React.ReactNode][]; action: string; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <article className="border-t border-line py-5 first:border-t-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h3 className="text-[15px] font-semibold tabular-nums">{title}</h3>{badge}</div>
          <p className="mt-1.5 max-w-[72ch] text-sm leading-relaxed text-subtle">{why}</p>
        </div>
        <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : action}</Button>
      </div>
      <dl className="mt-4 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-[13px] text-subtle">{k}</dt><dd className="mt-0.5 break-words">{v}</dd></div>)}
      </dl>
      {open && <div className="mt-5 space-y-4 rounded-md bg-surface p-4 sm:p-5">{children}</div>}
    </article>
  );
}
