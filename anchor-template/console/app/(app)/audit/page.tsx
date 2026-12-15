'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { bizGet } from '@/lib/api';
import { useMemberNames } from '@/lib/members';
import { dateTime, words } from '@/lib/format';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Empty, LoadError, Mono, PageHeader, SearchField, Section } from '@/components/ui/kit';

interface Entry { seq: number; action: string; detail: string; actor: string; hash: string; prevHash: string; at: number }

export default function AuditPage() {
  const nameOf = useMemberNames();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['audit'], queryFn: () => bizGet<{ audit: Entry[] }>('/admin/compliance/audit'), refetchInterval: 30000 });
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const all = data?.audit ?? [];
  const rows = all.filter((e) => !term || [e.action, words(e.action), nameOf(e.actor), e.actor, e.detail].some((v) => v.toLowerCase().includes(term)));

  return (
    <>
      <PageHeader title="Audit log" desc="Every operator and system action, in order. Each entry carries the fingerprint of the one before it, so an edited or missing entry breaks the chain." />
      <div className="mb-4"><SearchField label="Search the audit log" value={q} onChange={setQ} placeholder="Action, person or detail" /></div>
      <Section flush>
        {isLoading ? <RowsSkeleton rows={7} /> : error && !data ? <LoadError what="the audit log" retry={refetch} />
          : !rows.length ? <Empty title={all.length ? 'No entries match' : 'No entries yet'}>{all.length ? 'Try a different word, or clear the search.' : 'Actions taken in this console will be recorded here.'}</Empty> : (
            <ol className="divide-y divide-line">{rows.map((e) => (
              <li key={e.seq} className="grid grid-cols-[2.5rem_1fr] gap-x-3 px-0 py-3.5 text-sm sm:grid-cols-[2.5rem_1fr_auto]">
                <span className="text-subtle tabular-nums">{e.seq}</span>
                <div className="min-w-0"><p className="font-medium">{words(e.action)}</p><p className="mt-0.5 break-words leading-relaxed text-subtle">{e.detail}</p><p className="mt-1.5 text-[13px] text-subtle">Fingerprint <Mono>{e.hash?.slice(0, 10)}</Mono>, follows <Mono>{e.prevHash?.slice(0, 10)}</Mono></p></div>
                <p className="col-start-2 mt-1 text-[13px] text-subtle sm:col-start-3 sm:mt-0 sm:text-right"><span title={e.actor} className="text-ink">{nameOf(e.actor)}</span><span className="sm:block"><span className="sm:hidden">, </span>{dateTime(new Date(e.at).toISOString())}</span></p>
              </li>))}</ol>)}
      </Section>
    </>
  );
}
