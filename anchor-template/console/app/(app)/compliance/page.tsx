'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { bizGet, bizPost } from '@/lib/api';
import { dateTime, inr } from '@/lib/format';
import { DetailPanel, PanelSection } from '@/components/detail-panel';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { RowButton, rowClass, Table, TBody, TD, TH, THead, TNum, TR } from '@/components/ui/table';
import { ConfirmButton, control, Empty, errorText, Field, LoadError, Notice, PageHeader, Row, Rows, Section, Segmented } from '@/components/ui/kit';

interface Case {
  id: string; user: { id: string; name: string; initials: string; status: string; risk: string; txCount: number };
  reason: string; severity: string; assignee: string | null; status: string; at: number; amount: number; relatedTx: number; note: string | null;
}

const isOpen = (s: string) => ['open', 'reviewing', 'flagged', 'pending'].includes(s);
// `filed` is a status in our own database. The server sends nothing to FIU-IND, so the console says "marked as reported".
const statusOf = (s: string): { tone: BadgeTone; label: string } => (s === 'cleared' ? { tone: 'success', label: 'Cleared' } : s === 'filed' ? { tone: 'info', label: 'Reported' } : { tone: 'warning', label: 'To review' });
const riskOf = (s: string): { tone: BadgeTone; label: string } => (s === 'high' ? { tone: 'danger', label: 'High' } : s === 'med' ? { tone: 'warning', label: 'Medium' } : { tone: 'neutral', label: 'Low' });
const FILTERS = [
  { key: 'open', label: 'To review', has: isOpen }, { key: 'cleared', label: 'Cleared', has: (s: string) => s === 'cleared' },
  { key: 'filed', label: 'Reported', has: (s: string) => s === 'filed' }, { key: 'all', label: 'All', has: () => true },
] as const;
const at = (ms: number) => dateTime(new Date(ms).toISOString());

export default function CompliancePage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['compliance'], queryFn: () => bizGet<{ cases: Case[] }>('/admin/compliance/cases'), refetchInterval: 30000 });
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  const all = data?.cases ?? [];
  const rows = all.filter((c) => FILTERS.find((f) => f.key === filter)!.has(c.status));
  const open = all.find((c) => c.id === openId);

  return (
    <>
      <PageHeader title="Compliance cases" desc="Customers flagged for a person to look at. Clear the case, or mark it as reported once you have filed a report yourself." />
      <div className="mb-4"><Segmented label="Show" value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ key: f.key, label: f.label, count: data ? all.filter((c) => f.has(c.status)).length : undefined }))} /></div>
      <Section flush>
        {isLoading ? <RowsSkeleton rows={4} /> : error && !data ? <LoadError what="the cases" retry={refetch} />
          : !rows.length ? <Empty title={filter === 'open' ? 'Nothing to review' : 'No cases here'}>{filter === 'open' && 'Flagged customers will be listed here.'}</Empty> : (
            <Table><THead><TR><TH>Customer</TH><TH>Why it was flagged</TH><TH>Risk</TH><TH>Status</TH><TH className="text-right">Amount</TH><TH>Opened</TH></TR></THead>
              <TBody>{rows.map((c) => { const s = statusOf(c.status); const r = riskOf(c.severity); return (
                <TR key={c.id} onClick={() => setOpenId(c.id)} className={rowClass(openId === c.id)}>
                  <TD><RowButton>{c.user.name}</RowButton></TD><TD className="min-w-64 !whitespace-normal text-subtle">{c.reason}</TD><TD><Badge tone={r.tone}>{r.label}</Badge></TD><TD><Badge tone={s.tone}>{s.label}</Badge></TD>
                  <TNum>{inr(c.amount)}</TNum><TD className="text-subtle">{at(c.at)}</TD>
                </TR>); })}</TBody></Table>)}
      </Section>
      {open && <CaseDetail key={open.id} c={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

function CaseDetail({ c, onClose }: { c: Case; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState(c.note ?? '');
  const resolve = useMutation({ mutationFn: (status: 'cleared' | 'filed') => bizPost(`/admin/compliance/cases/${c.id}/resolve`, { status, note }), onSuccess: () => qc.invalidateQueries({ queryKey: ['compliance'] }) });
  const open = isOpen(c.status);
  const s = statusOf(c.status);

  return (
    <DetailPanel onClose={onClose} title={c.user.name} subtitle={`Case ${c.id}`} badge={<Badge tone={s.tone}>{s.label}</Badge>}
      footer={open ? (
        <div className="flex flex-wrap gap-2">
          <Button disabled={resolve.isPending} busy={resolve.isPending && resolve.variables === 'cleared'} onClick={() => resolve.mutate('cleared')}>Clear case</Button>
          <ConfirmButton variant="outline" confirmVariant="default" disabled={resolve.isPending} busy={resolve.isPending && resolve.variables === 'filed'} title="Mark this case as reported?" confirm="Mark as reported" onConfirm={() => resolve.mutate('filed')}
            body="This records in the audit log that a suspicious transaction report was filed. NordStern does not send anything to FIU-IND: file the report yourself first.">Mark as reported</ConfirmButton>
        </div>
      ) : <p className="text-sm text-subtle">This case is closed.</p>}>
      {resolve.isError && <Notice tone="danger">{errorText(resolve.error, 'The case was not updated.')}</Notice>}
      <PanelSection title="Why it was flagged"><p className="text-[15px] leading-relaxed">{c.reason}</p></PanelSection>
      <PanelSection title="Details"><Rows>
        <Row label="Risk">{riskOf(c.severity).label}</Row><Row label="Amount">{inr(c.amount)}</Row><Row label="Related transactions">{c.relatedTx}</Row><Row label="All transactions by this customer">{c.user.txCount}</Row>
        <Row label="Assigned to">{c.assignee ?? 'Nobody'}</Row><Row label="Opened">{at(c.at)}</Row>
      </Rows></PanelSection>
      <Field label="Decision note" hint={open ? 'Saved with the case when you close it.' : undefined}>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} disabled={!open} placeholder={open ? 'What you checked and what you decided' : 'No note was left'} className={`${control} h-auto py-2.5 leading-relaxed`} />
      </Field>
    </DetailPanel>
  );
}
