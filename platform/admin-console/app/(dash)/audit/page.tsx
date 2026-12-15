'use client';

import { useState } from 'react';
import { DetailPanel, Mono, PageHeader, PanelSection, Row, RowButton, rowClass, Rows, SearchField, Section, Table, TBody, TD, TH, THead, TR } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { formatDateTime, words } from '@/lib/format';
import { Listing } from '@/components/ui';

interface AuditRow { id: string; action: string; actorType: string | null; resourceType: string | null; resourceId: string | null; metadata: unknown; requestId: string | null; ip: string | null; userAgent: string | null; createdAt: string; actorEmail: string | null; organizationName: string | null }
const who = (r: AuditRow) => r.actorEmail ?? words(r.actorType ?? 'system');

export default function AuditPage() {
  const state = useAdminData<AuditRow[]>('/admin/audit-logs');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<AuditRow | null>(null);
  const all = state.data ?? [], s = q.trim().toLowerCase();
  const rows = s ? all.filter((r) => [words(r.action), who(r), r.resourceType, r.organizationName, r.ip].some((f) => f?.toLowerCase().includes(s))) : all;
  const meta = open?.metadata && typeof open.metadata === 'object' ? Object.entries(open.metadata) : [];
  return (
    <>
      <PageHeader title="Audit log" desc="The 200 most recent actions that changed something. Entries cannot be edited or removed here." />
      <div className="mb-4"><SearchField label="Search the audit log" value={q} onChange={setQ} placeholder="Action, person, organisation or IP" /></div>
      <Section flush>
        <Listing state={state} what="the audit log" count={rows.length} empty={s ? { title: 'No match', body: 'The search covers the 200 most recent entries.' } : { title: 'Nothing recorded yet' }}>
          <Table>
            <THead><TR><TH>What happened</TH><TH>Who</TH><TH>Organisation</TH><TH className="text-right">When</TH></TR></THead>
            <TBody>{rows.map((r) => <TR key={r.id} className={rowClass(open?.id === r.id)} onClick={() => setOpen(r)}><TD><RowButton>{words(r.action)}</RowButton></TD><TD className="text-subtle">{who(r)}</TD><TD className="text-subtle">{r.organizationName ?? '—'}</TD><TD className="text-right text-subtle">{formatDateTime(r.createdAt)}</TD></TR>)}</TBody>
          </Table>
        </Listing>
      </Section>
      {open && (
        <DetailPanel title={words(open.action)} subtitle={formatDateTime(open.createdAt)} onClose={() => setOpen(null)}>
          <PanelSection title="Who"><Rows><Row label="Person or system">{who(open)}</Row><Row label="Organisation">{open.organizationName ?? '—'}</Row><Row label="IP address">{open.ip ?? '—'}</Row>{open.userAgent && <Row label="Device">{open.userAgent}</Row>}</Rows></PanelSection>
          <PanelSection title="What"><Rows><Row label="Type">{words(open.resourceType)}</Row><Row label="ID"><Mono className="break-all">{open.resourceId ?? '—'}</Mono></Row><Row label="Request"><Mono className="break-all">{open.requestId ?? '—'}</Mono></Row></Rows></PanelSection>
          {meta.length > 0 && <PanelSection title="Details"><Rows>{meta.map(([k, v]) => <Row key={k} label={words(k)}>{v !== null && typeof v === 'object' ? <Mono className="break-all">{JSON.stringify(v)}</Mono> : String(v)}</Row>)}</Rows></PanelSection>}
        </DetailPanel>
      )}
    </>
  );
}
