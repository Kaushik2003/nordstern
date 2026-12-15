'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { bizGet, bizPost } from '@/lib/api';
import { useAnchor } from '@/components/anchor-context';
import { dateTime, kindLabel, legAmount, legSides, shortId, txStatus } from '@/lib/format';
import { ExplorerLink } from '@/components/explorer-link';
import { DetailPanel, PanelSection } from '@/components/detail-panel';
import { Journey } from '@/components/iso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { RowButton, rowClass, Table, TBody, TD, TH, THead, TNum, TR } from '@/components/ui/table';
import { ConfirmButton, Empty, errorText, LoadError, Mono, Notice, PageHeader, Row, Rows, SearchField, Section, Segmented } from '@/components/ui/kit';

interface Tx {
  id: string; kind: string; status: string;
  amountIn: string | null; amountOut: string | null; amountExpected: string | null;
  memo: string | null; destination: string | null; stellarTx: string | null;
  startedAt: string | null; completedAt: string | null; updatedAt: string | null;
}

const FILTERS = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'deposit', label: 'Purchases', match: (t: Tx) => t.kind === 'deposit' },
  { key: 'withdrawal', label: 'Sales', match: (t: Tx) => t.kind === 'withdrawal' },
  { key: 'pending', label: 'In progress', match: (t: Tx) => t.status.startsWith('pending') },
  { key: 'failed', label: 'Failed', match: (t: Tx) => txStatus(t.status).stuck },
] as const;
type Filter = (typeof FILTERS)[number]['key'];

function Transactions() {
  const { assetCode } = useAnchor();
  const asked = useSearchParams().get('filter');
  const [filter, setFilter] = useState<Filter>(FILTERS.find((f) => f.key === asked)?.key ?? 'all');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, isLoading, isFetching, error, refetch } = useQuery({ queryKey: ['transactions'], queryFn: () => bizGet<{ transactions: Tx[] }>('/admin/transactions'), refetchInterval: 15000 });

  const all = data?.transactions ?? [];
  const term = q.trim().toLowerCase();
  const rows = all.filter((t) => FILTERS.find((f) => f.key === filter)!.match(t))
    .filter((t) => !term || [t.id, t.memo, t.destination, t.stellarTx].some((v) => v?.toLowerCase().includes(term)));
  const open = all.find((t) => t.id === openId);

  return (
    <>
      <PageHeader title="Transactions" desc={`Every purchase and sale of ${assetCode}. Refreshes every 15 seconds.`}>
        <Button variant="outline" size="sm" onClick={() => refetch()}><RefreshCw className={`size-4 ${isFetching ? 'animate-spin' : ''}`} />Refresh</Button>
      </PageHeader>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Show" value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ key: f.key, label: f.label, count: data ? all.filter(f.match).length : undefined }))} />
        <div className="w-full sm:w-72"><SearchField label="Search transactions" value={q} onChange={setQ} placeholder="ID, memo, account or hash" /></div>
      </div>
      <Section flush>
        {isLoading ? <RowsSkeleton rows={7} /> : error && !data ? <LoadError what="transactions" retry={refetch} />
          : !rows.length ? <Empty title={all.length ? 'Nothing matches' : 'No transactions yet'}>{all.length ? 'Try another filter or clear the search.' : 'They will appear here as soon as a customer starts a purchase or a sale.'}</Empty> : (
            <Table><THead><TR><TH>Type</TH><TH>Status</TH><TH className="text-right">Received</TH><TH className="text-right">Sent</TH><TH>Memo</TH><TH>Started</TH></TR></THead>
              <TBody>{rows.map((t) => { const s = txStatus(t.status); return (
                <TR key={t.id} onClick={() => setOpenId(t.id)} className={rowClass(openId === t.id)}>
                  <TD><RowButton>{kindLabel(t.kind)}</RowButton></TD><TD><Badge tone={s.tone}>{s.label}</Badge></TD>
                  <TNum>{legAmount(t.kind, 'in', t.amountIn, assetCode)}</TNum><TNum>{legAmount(t.kind, 'out', t.amountOut, assetCode)}</TNum>
                  <TD><Mono className="text-subtle">{shortId(t.memo, 6)}</Mono></TD><TD className="text-subtle">{dateTime(t.startedAt)}</TD>
                </TR>); })}</TBody></Table>)}
      </Section>
      {open && <Detail key={open.id} tx={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

/** Where the money came from and where it has got to, drawn and in words. */
function TwoSides({ tx }: { tx: Tx }) {
  const { bank, stellar } = legSides(tx.kind, tx.status, tx.stellarTx);
  const say = (n: number, yes: string, no: string) => (n === 1 ? yes : n ? 'Being checked' : no);
  const sale = tx.kind === 'withdrawal';
  const stopped = !['completed', 'incomplete'].includes(tx.status) && !tx.status.startsWith('pending');
  const sides = [
    <p key="bank"><b className="block font-semibold text-ink">Bank</b><span className="text-subtle">{say(bank, sale ? 'Paid out' : 'Received', sale ? 'Not paid out' : 'Not received')}</span></p>,
    <p key="stellar"><b className="block font-semibold text-brand-800">Stellar</b><span className="text-subtle">{say(stellar, sale ? 'Received' : 'Sent', sale ? 'Not received' : 'Not sent')}</span></p>,
  ];
  return (
    <div className="rounded-card bg-paper px-5 py-4 text-sm">
      <Journey from={sale ? 'network' : 'bank'} to={sale ? 'bank' : 'network'} sent={sale ? stellar : bank} arrived={sale ? bank : stellar} stopped={stopped} className="mb-2 w-full" />
      <div className="flex justify-between gap-4 [&>p:last-child]:text-right">{sale ? sides.reverse() : sides}</div>
    </div>
  );
}

function Detail({ tx, onClose }: { tx: Tx; onClose: () => void }) {
  const { assetCode } = useAnchor();
  const qc = useQueryClient();
  const s = txStatus(tx.status);
  const act = useMutation({
    mutationFn: (action: 'retry' | 'refund') => bizPost(`/admin/transactions/${tx.id}/${action}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['transactions'] }); qc.invalidateQueries({ queryKey: ['summary'] }); },
  });
  const amount = (leg: 'in' | 'out', v: string | null) => legAmount(tx.kind, leg, v, assetCode);

  return (
    <DetailPanel onClose={onClose} title={kindLabel(tx.kind)} subtitle={<Mono>{shortId(tx.id, 10)}</Mono>} badge={<Badge tone={s.tone}>{s.label}</Badge>}
      footer={s.stuck || tx.status.startsWith('pending') ? (
        <div className="flex flex-wrap gap-2">
          <ConfirmButton variant="outline" busy={act.isPending && act.variables === 'retry'} title="Retry this transaction?" confirm="Retry" onConfirm={() => act.mutate('retry')}
            body="NordStern picks up from the last completed step. Retrying is safe: a step that already moved money is not repeated.">Retry</ConfirmButton>
          <ConfirmButton variant="destructive" busy={act.isPending && act.variables === 'refund'} title="Refund this transaction?" confirm="Refund" onConfirm={() => act.mutate('refund')}
            body={<>This returns <b className="font-semibold text-ink">{amount('in', tx.amountIn)}</b> to the sender and cannot be undone.</>}>Refund</ConfirmButton>
        </div>
      ) : <p className="text-sm text-subtle">This transaction is finished, so there is nothing to act on.</p>}>
      {act.isSuccess && <Notice tone="success">{act.variables === 'retry' ? 'Retry submitted.' : 'Refund submitted.'}</Notice>}
      {act.isError && <Notice tone="danger">{errorText(act.error, 'That did not go through. Nothing was changed.')}</Notice>}
      <TwoSides tx={tx} />
      <PanelSection title="Amounts"><Rows><Row label="Received">{amount('in', tx.amountIn)}</Row><Row label="Sent">{amount('out', tx.amountOut)}</Row><Row label="Expected">{amount(tx.kind === 'deposit' ? 'out' : 'in', tx.amountExpected)}</Row></Rows></PanelSection>
      <PanelSection title="Timeline"><Rows><Row label="Started">{dateTime(tx.startedAt)}</Row><Row label="Last updated">{dateTime(tx.updatedAt)}</Row><Row label="Completed">{dateTime(tx.completedAt)}</Row></Rows></PanelSection>
      <PanelSection title="References"><Rows>
        <Row label="Customer account"><ExplorerLink kind="account" value={tx.destination}><Mono>{shortId(tx.destination, 8)}</Mono></ExplorerLink></Row>
        <Row label="Memo"><Mono>{tx.memo ?? '—'}</Mono></Row>
        <Row label="Stellar transaction"><ExplorerLink kind="tx" value={tx.stellarTx}><Mono>{shortId(tx.stellarTx, 8)}</Mono></ExplorerLink></Row>
        <Row label="Transaction ID"><Mono className="break-all">{tx.id}</Mono></Row>
      </Rows></PanelSection>
    </DetailPanel>
  );
}

export default function TransactionsPage() {
  return <Suspense fallback={<RowsSkeleton rows={7} />}><Transactions /></Suspense>;
}
