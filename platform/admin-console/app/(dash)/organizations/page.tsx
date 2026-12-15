'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PageHeader, rowClass, SearchField, Section, Table, TBody, TD, TH, THead, TNum, TR } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { formatDate } from '@/lib/format';
import { Listing, Status, TextLink } from '@/components/ui';

interface OrgRow { id: string; name: string; slug: string; country: string | null; primaryGoal: string | null; status: string; createdAt: string; memberCount: number; anchorCount: number }

export default function OrganizationsPage() {
  const router = useRouter();
  const state = useAdminData<OrgRow[]>('/admin/organizations');
  const [q, setQ] = useState('');
  const all = state.data ?? [];
  const rows = all.filter((o) => `${o.name} ${o.slug} ${o.country ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <PageHeader title="Organisations" desc="The businesses on NordStern. Each one owns its anchors, members and keys." />
      <div className="mb-4"><SearchField label="Search organisations" value={q} onChange={setQ} placeholder="Name, address or country" /></div>
      <Section flush>
        <Listing state={state} what="organisations" count={rows.length} empty={q ? { title: 'No match', body: 'Try part of the name.' } : { title: 'No organisations yet', body: 'One is created when a founder uses the link from an approved application.' }}>
          <Table>
            <THead><TR><TH>Organisation</TH><TH>Country</TH><TH className="text-right">Members</TH><TH className="text-right">Anchors</TH><TH>Status</TH><TH className="text-right">Created</TH></TR></THead>
            <TBody>{rows.map((o) => <TR key={o.id} className={rowClass()} onClick={() => router.push(`/organizations/${o.id}`)}><TD><TextLink href={`/organizations/${o.id}`} onClick={(e) => e.stopPropagation()}>{o.name}</TextLink><span className="block text-[13px] text-subtle">{o.slug}</span></TD><TD className="text-subtle">{o.country ?? '—'}</TD><TNum>{o.memberCount}</TNum><TNum>{o.anchorCount}</TNum><TD><Status value={o.status} /></TD><TD className="text-right text-subtle">{formatDate(o.createdAt)}</TD></TR>)}</TBody>
          </Table>
        </Listing>
      </Section>
    </>
  );
}
