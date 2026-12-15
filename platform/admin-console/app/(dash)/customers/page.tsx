'use client';

import { useState } from 'react';
import { PageHeader, SearchField, Section, Segmented, Table, TBody, TD, TH, THead, TNum, TR } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { formatDate } from '@/lib/format';
import { Listing, Status, Two } from '@/components/ui';

interface CustomerRow { id: string; email: string; fullName: string | null; kycStatus: string; diditVerifiedAt: string | null; lastLoginAt: string | null; createdAt: string; walletCount: number }

export default function CustomersPage() {
  const state = useAdminData<CustomerRow[]>('/admin/customers');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const all = state.data ?? [];
  const n = (s: string) => all.filter((c) => c.kycStatus === s).length;
  const rows = all.filter((c) => (filter === 'all' || c.kycStatus === filter) && `${c.email} ${c.fullName ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <PageHeader title="Customers" desc="People who use any anchor. They verify once with Didit. Their USDC stays in their own wallet, and each anchor keeps its own transactions." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchField label="Search customers" value={q} onChange={setQ} placeholder="Name or email" />
        <Segmented label="Filter by identity check" value={filter} onChange={setFilter} options={[{ key: 'all', label: 'All', count: all.length }, { key: 'approved', label: 'Approved', count: n('approved') }, { key: 'pending', label: 'In progress', count: n('pending') }, { key: 'declined', label: 'Declined', count: n('declined') }]} />
      </div>
      <Section flush>
        <Listing state={state} what="customers" count={rows.length} empty={all.length ? { title: 'No match', body: 'Change the search or the filter.' } : { title: 'No customers yet' }}>
          <Table>
            <THead><TR><TH>Person</TH><TH>Identity check</TH><TH>Approved on</TH><TH className="text-right">Wallets</TH><TH>Last sign-in</TH><TH className="text-right">Joined</TH></TR></THead>
            <TBody>{rows.map((c) => <TR key={c.id}><TD>{c.fullName ? <Two a={c.fullName} b={c.email} /> : <Two a={c.email} />}</TD><TD><Status value={c.kycStatus} /></TD><TD className="text-subtle">{c.diditVerifiedAt ? formatDate(c.diditVerifiedAt) : '—'}</TD><TNum>{c.walletCount}</TNum><TD className="text-subtle">{formatDate(c.lastLoginAt)}</TD><TD className="text-right text-subtle">{formatDate(c.createdAt)}</TD></TR>)}</TBody>
          </Table>
        </Listing>
      </Section>
    </>
  );
}
