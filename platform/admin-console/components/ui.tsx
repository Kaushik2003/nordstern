'use client';

import Link from 'next/link';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { Badge, Button, Empty, LoadError, Mono, Notice, PageHeader, RowsSkeleton, Section, type BadgeTone } from '@nordstern/shared-ui';
import { words } from '@/lib/format';

// One tone per status, for the whole console. Anything failed is red, anything waiting on us is amber.
const TONE: Record<string, BadgeTone> = {
  applied: 'warning', approved: 'success', rejected: 'neutral',
  draft: 'neutral', provisioning: 'info', active: 'success', error: 'danger', suspended: 'warning', removed: 'neutral',
  pending: 'warning', running: 'info', completed: 'success', failed: 'danger', cancelled: 'neutral',
  unverified: 'neutral', declined: 'danger', revoked: 'neutral',
};
const LABEL: Record<string, string> = { applied: 'To review', provisioning: 'Setting up', error: 'Setup failed', active: 'Active' };
export const Status = ({ value }: { value: string | null | undefined }) => (value ? <Badge tone={TONE[value] ?? 'neutral'}>{LABEL[value] ?? words(value)}</Badge> : <span className="text-subtle">—</span>);
export const NetworkBadge = ({ value }: { value: string }) => <Badge tone={value === 'mainnet' ? 'info' : 'neutral'}>{words(value)}</Badge>;

export const Refresh = ({ onClick, busy }: { onClick: () => void; busy?: boolean }) => <Button variant="outline" onClick={onClick} disabled={busy}><RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} aria-hidden />Refresh</Button>;
export const Back = ({ href, children }: { href: string; children: React.ReactNode }) => <Link href={href} className="mb-5 inline-flex items-center gap-1.5 text-sm text-brand-700 underline-offset-4 hover:underline"><ArrowLeft className="size-4" aria-hidden />{children}</Link>;
export const TextLink = (p: React.ComponentProps<typeof Link>) => <Link {...p} className="font-medium text-brand-700 underline-offset-4 hover:underline" />;


/** Two lines in one cell: what it is, and the detail that tells it apart. */
export const Two = ({ a, b }: { a: React.ReactNode; b?: React.ReactNode }) => <><span className="block font-medium">{a}</span>{b && <span className="block text-[13px] text-subtle">{b}</span>}</>;
export const Tags = ({ items }: { items?: string[] | null }) => (items?.length ? <span className="flex flex-wrap gap-1.5">{items.map((s) => <Mono key={s} className="rounded-md bg-surface px-1.5 py-0.5">{s}</Mono>)}</span> : <span className="text-subtle">None</span>);

interface Load { loading: boolean; error: string; reload: () => Promise<void> | void }
/** Picks the state a list is in: loading, failed, empty, or the table itself. */
export function Listing({ state, what, count, empty, children }: { state: Load; what: string; count: number; empty: { title: string; body?: React.ReactNode }; children: React.ReactNode }) {
  if (state.error && !count) return <LoadError what={what} retry={() => void state.reload()} />;
  if (state.loading && !count) return <RowsSkeleton />;
  if (!count) return <Empty title={empty.title}>{empty.body}</Empty>;
  return <>{state.error && <div className="pb-4"><Notice tone="danger">We could not refresh {what}. These are the last ones we loaded.</Notice></div>}{children}</>;
}

/** A page whose data does not exist or cannot be read yet. It never shows numbers. */
export function PlannedPage({ title, desc, why, will, caution }: { title: string; desc: string; why: string; will: string[]; caution?: string }) {
  return (
    <>
      <PageHeader title={title} desc={desc}><Badge tone="neutral">Planned</Badge></PageHeader>
      <div className="max-w-[720px]">
        <Section title="Not built yet">
          <p className="max-w-[64ch] text-[15px] leading-relaxed text-subtle">{why}</p>
          <h3 className="mb-2 mt-6 text-sm font-semibold">What this page will show</h3>
          <ul className="divide-y divide-line text-sm">{will.map((w) => <li key={w} className="py-2.5 first:pt-0 last:pb-0">{w}</li>)}</ul>
        </Section>
        {caution && <Notice className="mt-5">{caution}</Notice>}
      </div>
    </>
  );
}
