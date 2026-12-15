'use client';

import { useId, useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Side panel for one record. A native modal dialog: focus moves in and returns to the row that
// opened it, Escape and the backdrop close it, and the list behind keeps its place.
export function DetailPanel({ onClose, title, subtitle, badge, footer, children }: {
  onClose: () => void; title: React.ReactNode; subtitle?: React.ReactNode; badge?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);

  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); if (e.target === ref.current) onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className="ml-auto mr-0 my-0 h-dvh max-h-none w-full max-w-none bg-canvas p-0 text-ink backdrop:bg-noir/30 open:animate-[panel-in_.22s_var(--ease-out-expo)] sm:w-[var(--panel-w)]">
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5"><h2 id={id} className="text-lg font-semibold tracking-[-0.012em]">{title}</h2>{badge}</div>
            {subtitle && <div className="mt-1 truncate text-sm text-subtle">{subtitle}</div>}
          </div>
          <Button variant="ghost" size="icon" aria-label="Close" className="-mr-2 -mt-1" onClick={onClose}><X className="size-[18px]" /></Button>
        </div>
        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="border-t border-line px-6 py-4">{footer}</div>}
      </div>
    </dialog>
  );
}

export const PanelSection = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section><h3 className="mb-3 text-sm font-semibold">{title}</h3>{children}</section>
);
