'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, ScrollText, ShieldCheck, Webhook } from 'lucide-react';
import { bizGet } from '@/lib/api';
import { useAnchor } from '@/components/anchor-context';
import { useMemberNames } from '@/lib/members';
import { dateTime, kindLabel, legAmount, relativeTime, txStatus, words } from '@/lib/format';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Empty, LoadError, PageHeader, Section } from '@/components/ui/kit';

interface Item { type: 'deposit' | 'withdrawal' | 'audit' | 'kyc' | 'webhook'; title: string; detail: string | null; amountIn: string | null; amountOut: string | null; status: string; actor: string | null; at: number }
const ICON = { deposit: ArrowDownLeft, withdrawal: ArrowUpRight, audit: ScrollText, kyc: ShieldCheck, webhook: Webhook };

function describe(it: Item, code: string): { line: string; note?: string; badge?: { tone: BadgeTone; label: string } } {
  if (it.type === 'deposit' || it.type === 'withdrawal') {
    const s = txStatus(it.status);
    return { line: `${kindLabel(it.type)}${it.amountIn ? ` of ${legAmount(it.type, 'in', it.amountIn, code)}` : ''}`, badge: { tone: s.tone, label: s.label } };
  }
  if (it.type === 'kyc') {
    const s = it.status.toLowerCase();
    return { line: 'Identity check', badge: { tone: s === 'approved' || s === 'verified' ? 'success' : s === 'declined' ? 'danger' : 'warning', label: words(s) } };
  }
  if (it.type === 'webhook') {
    const code = Number(it.status);
    const ok = it.status.toLowerCase() === 'ok' || (code >= 200 && code < 300);
    return { line: 'Provider message received', note: it.detail ?? undefined, badge: { tone: ok ? 'success' : 'danger', label: ok ? 'Accepted' : words(it.status) } };
  }
  return { line: it.detail ?? words(it.title), note: it.detail ? words(it.title) : undefined };
}

export default function ActivityPage() {
  const { assetCode } = useAnchor();
  const nameOf = useMemberNames();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['activity'], queryFn: () => bizGet<{ activity: Item[] }>('/admin/activity'), refetchInterval: 6000 });
  const items = data?.activity ?? [];
  return (
    <>
      <PageHeader title="Activity" desc="Transactions, identity checks, provider messages and operator actions, newest first. Refreshes every 6 seconds." />
      <Section flush>
        {isLoading ? <RowsSkeleton rows={8} /> : error && !data ? <LoadError what="the activity feed" retry={refetch} /> : !items.length ? <Empty title="No activity yet">Everything that happens on your anchor will be listed here.</Empty> : (
          <ul className="divide-y divide-line">{items.map((it, i) => {
            const Icon = ICON[it.type];
            const d = describe(it, assetCode);
            const note = [d.note, it.actor && `by ${nameOf(it.actor)}`].filter(Boolean).join(' ');
            return (
              <li key={`${it.at}-${i}`} className="flex items-center gap-3.5 px-0 py-3">
                <Icon className="size-[18px] shrink-0 text-subtle" aria-hidden />
                <div className="min-w-0 flex-1 text-sm"><p className="break-words font-medium">{d.line}</p>{note && <p className="text-[13px] text-subtle">{note}</p>}</div>
                {d.badge && <Badge tone={d.badge.tone}>{d.badge.label}</Badge>}
                <time dateTime={new Date(it.at).toISOString()} title={dateTime(new Date(it.at).toISOString())} className="w-16 shrink-0 text-right text-[13px] text-subtle">{relativeTime(it.at)}</time>
              </li>);
          })}</ul>)}
      </Section>
    </>
  );
}
