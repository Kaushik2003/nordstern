'use client';

import { useState } from 'react';
import { PageHeader, Section, Segmented } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { Listing, Refresh } from '@/components/ui';
import { JobsTable, type Job } from '@/components/tables';

export default function ProvisioningPage() {
  const state = useAdminData<Job[]>('/admin/provisioning-jobs');
  const [filter, setFilter] = useState('all');
  const all = state.data ?? [];
  const rows = filter === 'all' ? all : all.filter((j) => j.status === filter);
  const n = (s: string) => all.filter((j) => j.status === s).length;
  return (
    <>
      <PageHeader title="Setup runs" desc="Each attempt to create an anchor’s accounts, database and servers. Mainnet runs wait for a go-live review."><Refresh onClick={() => void state.reload()} busy={state.loading} /></PageHeader>
      <div className="mb-4"><Segmented label="Filter runs" value={filter} onChange={setFilter} options={[{ key: 'all', label: 'All', count: all.length }, { key: 'running', label: 'Running', count: n('running') }, { key: 'pending', label: 'Waiting', count: n('pending') }, { key: 'failed', label: 'Failed', count: n('failed') }, { key: 'completed', label: 'Completed', count: n('completed') }]} /></div>
      <Section flush><Listing state={state} what="setup runs" count={rows.length} empty={all.length ? { title: 'No runs with this status' } : { title: 'No setup runs yet', body: 'The first one starts when a founder launches an approved anchor.' }}><JobsTable jobs={rows} showAnchor /></Listing></Section>
    </>
  );
}
