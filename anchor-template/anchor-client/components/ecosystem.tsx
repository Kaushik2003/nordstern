'use client';

// Attribution. The anchor is the brand the customer chose; NordStern runs the infrastructure and
// DIDIT checks identity. These marks say so quietly and never compete with the anchor's name.

import { useRef } from 'react';
import { X } from 'lucide-react';
import { useBrand } from '@/components/brand-context';
import { Rows, Row } from '@/components/receipt';
import { cn } from '@/lib/cn';

export function NordSternMark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 align-middle', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/nordstern-mark.png" alt="" className="inline-block size-[1.15em] rounded-[3px] object-contain" />
      <span className="font-semibold text-ink">NordStern</span>
    </span>
  );
}

export function DiditMark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 align-middle', className)}>
      <svg viewBox="0 0 24 24" className="size-[1.15em]" aria-hidden>
        <rect width="24" height="24" rx="6" fill="#111111" />
        <path d="M7 12.4l3 3 7-7.2" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="font-semibold text-ink">DIDIT</span>
    </span>
  );
}

/** Footer line that opens a short explanation of who does what. */
export function ProvisionedByNordStern() {
  const { name } = useBrand();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button onClick={() => dialog.current?.showModal()} className="inline-flex items-center gap-1.5 text-[13px] text-muted transition-colors hover:text-ink">
        Provisioned by <NordSternMark />
      </button>
      <dialog ref={dialog} aria-labelledby="who-does-what" onClick={e => { if (e.target === dialog.current) dialog.current?.close(); }}>
        <div className="p-6">
          <div className="flex items-start justify-between gap-4">
            <h2 id="who-does-what" className="text-lg font-semibold">Who runs this service</h2>
            <button onClick={() => dialog.current?.close()} aria-label="Close" className="-m-2 grid size-10 place-items-center rounded-lg text-muted hover:bg-surface hover:text-ink"><X size={18} /></button>
          </div>
          <Rows>
            <Row label={name}>Your account, pricing and support</Row>
            <Row label="NordStern">The software behind transfers</Row>
            <Row label="DIDIT">Identity checks</Row>
            <Row label="Stellar">The network that settles transfers</Row>
          </Rows>
        </div>
      </dialog>
    </>
  );
}
