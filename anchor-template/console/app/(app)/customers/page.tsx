'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { bizGet } from '@/lib/api';
import { useAnchor } from '@/components/anchor-context';
import { assetAmt, dateTime, inr, kindLabel, shortId, txStatus, words } from '@/lib/format';
import { ExplorerLink } from '@/components/explorer-link';
import { DetailPanel, PanelSection } from '@/components/detail-panel';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { RowButton, rowClass, Table, TBody, TD, TH, THead, TNum, TR } from '@/components/ui/table';
import { Empty, LoadError, Mono, PageHeader, Row, Rows, SearchField, Section } from '@/components/ui/kit';

// Customers are derived from real transactions (see /admin/users). Only what is known is shown.
interface Customer { id: string; account: string; txCount: number; completedVolume: number; firstSeen: number; lastSeen: number; kycStatus: string | null; fullName?: string | null; email?: string | null; country?: string | null }
interface Tx { id: string; kind: string; status: string; amountIn: string | null; amountOut: string | null; destination: string | null; startedAt: string | null }

const at = (ms: number) => dateTime(new Date(ms).toISOString());
const title = (c: Customer) => c.fullName || c.email || 'Wallet only';
function Identity({ status }: { status: string | null }) {
  const tone: BadgeTone = status == null ? 'neutral' : ['approved', 'verified'].includes(status) ? 'success' : status === 'declined' ? 'danger' : 'warning';
  return <Badge tone={tone}>{status ? words(status) : 'Not started'}</Badge>;
}

export default function CustomersPage() {
  const { assetCode } = useAnchor();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['customers'], queryFn: () => bizGet<{ users: Customer[] }>('/admin/users'), refetchInterval: 30000 });
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const all = data?.users ?? [];
  const term = q.trim().toLowerCase();
  const rows = all.filter((u) => !term || [u.account, u.fullName, u.email].some((v) => v?.toLowerCase().includes(term)));
  const open = all.find((u) => u.id === openId);

  return (
    <>
      <PageHeader title="Customers" desc="Everyone who has transacted with your anchor, and where their identity check stands." />
      <div className="mb-4"><SearchField label="Search customers" value={q} onChange={setQ} placeholder="Name, email or account" /></div>
      <Section flush>
        {isLoading ? <RowsSkeleton /> : error && !data ? <LoadError what="customers" retry={refetch} />
          : !rows.length ? <Empty title={all.length ? 'No customers match' : 'No customers yet'}>{all.length ? 'Check the spelling, or clear the search.' : 'A customer appears here after their first transaction.'}</Empty> : (
            <Table><THead><TR><TH>Customer</TH><TH>Account</TH><TH>Identity</TH><TH className="text-right">Transactions</TH><TH className="text-right">Completed volume</TH><TH>Last active</TH></TR></THead>
              <TBody>{rows.map((u) => (
                <TR key={u.id} onClick={() => setOpenId(u.id)} className={rowClass(openId === u.id)}>
                  <TD><RowButton>{title(u)}</RowButton>{u.fullName && u.email && <span className="block text-[13px] text-subtle">{u.email}</span>}</TD>
                  <TD><Mono className="text-subtle">{shortId(u.account, 6)}</Mono></TD><TD><Identity status={u.kycStatus} /></TD>
                  <TNum>{u.txCount}</TNum><TNum>{assetAmt(u.completedVolume, assetCode)}</TNum><TD className="text-subtle">{at(u.lastSeen)}</TD>
                </TR>))}</TBody></Table>)}
      </Section>
      {open && <Detail c={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

function Detail({ c, onClose }: { c: Customer; onClose: () => void }) {
  const { assetCode } = useAnchor();
  const { data } = useQuery({ queryKey: ['transactions'], queryFn: () => bizGet<{ transactions: Tx[] }>('/admin/transactions') });
  const txs = (data?.transactions ?? []).filter((t) => t.destination === c.account);
  return (
    <DetailPanel onClose={onClose} title={title(c)} subtitle={<Mono>{shortId(c.account, 10)}</Mono>} badge={<Identity status={c.kycStatus} />}
      footer={<p className="text-sm text-subtle">Accounts cannot be frozen from here yet. To stop all customers, pause the anchor in Treasury.</p>}>
      <PanelSection title="Details"><Rows>
        <Row label="Name">{c.fullName || 'Not provided'}</Row><Row label="Email">{c.email || 'Not provided'}</Row><Row label="Country">{c.country || 'Not provided'}</Row>
        <Row label="Wallet"><ExplorerLink kind="account" value={c.account}><Mono>{shortId(c.account, 8)}</Mono></ExplorerLink></Row>
      </Rows></PanelSection>
      <PanelSection title="Activity"><Rows>
        <Row label="Transactions">{c.txCount}</Row><Row label="Completed volume">{assetAmt(c.completedVolume, assetCode)}</Row><Row label="First seen">{at(c.firstSeen)}</Row><Row label="Last active">{at(c.lastSeen)}</Row>
      </Rows></PanelSection>
      <PanelSection title="Transactions to this account">
        {!txs.length ? <p className="text-sm text-subtle">None in the recent list.</p> : (
          <ul className="divide-y divide-line">{txs.map((t) => { const s = txStatus(t.status); return (
            <li key={t.id} className="flex items-center gap-3 py-2.5 text-sm"><span className="flex-1"><span className="font-medium">{kindLabel(t.kind)}</span><span className="block text-[13px] text-subtle">{dateTime(t.startedAt)}</span></span>
              <Badge tone={s.tone}>{s.label}</Badge><span className="min-w-24 text-right font-medium tabular-nums">{inr(t.kind === 'deposit' ? t.amountIn : t.amountOut)}</span></li>); })}</ul>)}
      </PanelSection>
    </DetailPanel>
  );
}
