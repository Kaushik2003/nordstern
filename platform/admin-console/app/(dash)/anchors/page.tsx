'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { InitialMark, PageHeader, rowClass, Section, Segmented, Table, TBody, TD, TH, THead, Tooltip, TR } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { formatDate } from '@/lib/format';
import { Listing, NetworkBadge, Refresh, Status, TextLink } from '@/components/ui';

interface AnchorRow { id: string; name: string; slug: string; status: string; network: string; createdAt: string; organizationName: string | null; latestJobError: string | null }

export default function AnchorsPage() {
  const router = useRouter();
  const state = useAdminData<AnchorRow[]>('/admin/anchors');
  const [filter, setFilter] = useState('all');
  const all = state.data ?? [];
  const rows = filter === 'all' ? all : all.filter((a) => a.status === filter);
  const n = (s: string) => all.filter((a) => a.status === s).length;

  return (
    <>
      <PageHeader title="Anchors" desc="Every anchor and how far its setup has got. This does not show whether its servers are up right now."><Refresh onClick={() => void state.reload()} busy={state.loading} /></PageHeader>
      <div className="mb-4"><Segmented label="Filter anchors" value={filter} onChange={setFilter} options={[{ key: 'all', label: 'All', count: all.length }, { key: 'active', label: 'Active', count: n('active') }, { key: 'provisioning', label: 'Setting up', count: n('provisioning') }, { key: 'error', label: 'Failed', count: n('error') }, { key: 'suspended', label: 'Suspended', count: n('suspended') }]} /></div>
      <Section flush>
        <Listing state={state} what="anchors" count={rows.length} empty={all.length ? { title: 'No anchors with this status' } : { title: 'No anchors yet', body: 'One is created when a founder uses the link from an approved application.' }}>
          <Table>
            <THead><TR><TH>Anchor</TH><TH>Organisation</TH><TH>Network</TH><TH>Status</TH><TH className="text-right">Created</TH></TR></THead>
            <TBody>
              {rows.map((a) => (
                <TR key={a.id} className={rowClass()} onClick={() => router.push(`/anchors/${a.id}`)}>
                  <TD><div className="flex items-center gap-3"><InitialMark name={a.name} size={34} /><div><TextLink href={`/anchors/${a.id}`} onClick={(e) => e.stopPropagation()}>{a.name}</TextLink><span className="block text-[13px] text-subtle">{a.slug}</span></div></div></TD>
                  <TD className="text-subtle">{a.organizationName ?? '—'}</TD>
                  <TD><NetworkBadge value={a.network} /></TD>
                  <TD><Status value={a.status} />{a.latestJobError && <Tooltip content={a.latestJobError}><span tabIndex={0} className="mt-1 block max-w-72 truncate text-[13px] text-danger">{a.latestJobError}</span></Tooltip>}</TD>
                  <TD className="text-right text-subtle">{formatDate(a.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Listing>
      </Section>
    </>
  );
}
