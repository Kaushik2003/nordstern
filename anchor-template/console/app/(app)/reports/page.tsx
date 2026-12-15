'use client';

import { useQuery } from '@tanstack/react-query';
import { bizGet } from '@/lib/api';
import { useAnchor } from '@/components/anchor-context';
import { assetAmt, inr, num } from '@/lib/format';
import { LoadError, PageHeader, Row, Rows, Section } from '@/components/ui/kit';

interface Summary {
  treasury: { usdc: string | null; xlm: string | null };
  counts: { total: number; deposits: number; withdrawals: number; completed: number; pending: number };
  volume: { inrCollected: string; usdcDeposited: string; usdcWithdrawn: string; inrPaidOut: string };
}
interface Tx { kind: string; status: string }
interface Case { status: string; severity: string }
const isOpen = (s: string) => ['open', 'reviewing', 'flagged', 'pending'].includes(s);

export default function ReportsPage() {
  const { assetCode } = useAnchor();
  const summary = useQuery({ queryKey: ['summary'], queryFn: () => bizGet<Summary>('/admin/summary') });
  const txns = useQuery({ queryKey: ['transactions'], queryFn: () => bizGet<{ transactions: Tx[] }>('/admin/transactions') });
  const cases = useQuery({ queryKey: ['compliance'], queryFn: () => bizGet<{ cases: Case[] }>('/admin/compliance/cases') });
  const s = summary.data;
  const count = (n?: number) => (n == null ? '—' : String(n));
  const failed = txns.data?.transactions.filter((t) => t.kind === 'withdrawal' && (t.status === 'error' || t.status === 'expired')).length;
  const all = cases.data?.cases;
  const l = summary.isLoading;

  return (
    <>
      <PageHeader title="Reports" desc="Running totals since the anchor started, worked out from its own transactions and cases. Export is not available yet." />
      {summary.isError && !s ? <Section flush><LoadError what="the reports" retry={summary.refetch} /></Section> : (
        <div className="grid grid-cols-1 items-start gap-x-14 gap-y-12 lg:grid-cols-2">
          <Section title="Volume"><Rows>
            <Row label="Rupees collected" loading={l}>{inr(s?.volume.inrCollected)}</Row><Row label={`${assetCode} sent to buyers`} loading={l}>{assetAmt(s?.volume.usdcDeposited, assetCode)}</Row>
            <Row label={`${assetCode} received from sellers`} loading={l}>{assetAmt(s?.volume.usdcWithdrawn, assetCode)}</Row><Row label="Rupees paid out" loading={l}>{inr(s?.volume.inrPaidOut)}</Row>
          </Rows></Section>
          <Section title="Transactions"><Rows>
            <Row label="Purchases" loading={l}>{count(s?.counts.deposits)}</Row><Row label="Sales" loading={l}>{count(s?.counts.withdrawals)}</Row>
            <Row label="Completed" loading={l}>{s ? `${s.counts.completed} of ${s.counts.total}` : '—'}</Row><Row label="In progress" loading={l}>{count(s?.counts.pending)}</Row><Row label="Failed payouts" loading={txns.isLoading}>{count(failed)}</Row>
          </Rows></Section>
          <Section title="Treasury today" desc="Balances now. Past balances are not stored."><Rows><Row label={`${assetCode} ready to send`} loading={l}>{assetAmt(s?.treasury.usdc, assetCode)}</Row><Row label="XLM for network fees" loading={l}>{num(s?.treasury.xlm)}</Row></Rows></Section>
          <Section title="Compliance cases"><Rows>
            <Row label="Waiting for review" loading={cases.isLoading}>{count(all?.filter((c) => isOpen(c.status)).length)}</Row><Row label="Marked as reported" loading={cases.isLoading}>{count(all?.filter((c) => c.status === 'filed').length)}</Row><Row label="All cases" loading={cases.isLoading}>{count(all?.length)}</Row>
          </Rows></Section>
        </div>)}
    </>
  );
}
