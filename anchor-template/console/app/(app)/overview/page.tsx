'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CircleAlert, CircleCheck } from 'lucide-react';
import { bizGet } from '@/lib/api';
import { useAnchor } from '@/components/anchor-context';
import { assetAmt, inr, kindLabel, num, relativeTime, shortId, txStatus, words } from '@/lib/format';
import { ExplorerLink } from '@/components/explorer-link';
import { FlowChart } from '@/components/flow-chart';
import { Badge } from '@/components/ui/badge';
import { RowsSkeleton, Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TNum, TR } from '@/components/ui/table';
import { Empty, InkPanel, LoadError, Mono, PageHeader, Row, Rows, Section } from '@/components/ui/kit';

// Real anchor data from this anchor's business-server (/biz/admin/summary). Every number here
// is derived from actual transactions, the Platform DB, and Horizon — nothing is fabricated.
interface Summary {
  network: string;
  asset: { code: string; issuer: string; id: string };
  treasury: { address: string; usdc: string | null; xlm: string | null };
  rate?: { inrPerUsdc: string; usdInr?: string; xlmUsd?: string; xlmInr?: string; source?: string; asOf?: string };
  counts: { total: number; deposits: number; withdrawals: number; completed: number; pending: number };
  volume: { inrCollected: string; usdcDeposited: string; usdcWithdrawn: string; inrPaidOut: string };
  metrics: { tokensInCirculation: string; netFiatCollected: string; avgSettlementMinutes: string | null; netFlow24h: string; dailyOutflow: string };
  movementSeries: { date: string; inflow: string; outflow: string }[];
  attention: {
    withdrawalsAwaitingPayout: { count: number; amount: string };
    depositsPending: { count: number; amount: string };
    payoutFailed: { count: number; amount: string };
  };
  recent: { id: string; kind: string; dir: 'in' | 'out'; ref: string; status: string; inr: string | null; asset: string | null; startedAt: string | null; completedAt: string | null }[];
  reserveAccounts: { distribution: { address: string; assetBalance: string | null; xlm: string | null }; issuer: { address: string } };
  providers: { kyc: string; deposit: string; payout: string };
  health: Record<string, string>;
}

const more = 'inline-flex items-center gap-1 text-sm text-brand-700 underline-offset-4 hover:underline';

export default function OverviewPage() {
  const { name, assetCode } = useAnchor();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['summary'], queryFn: () => bizGet<Summary>('/admin/summary'), refetchInterval: 15000 });

  if (error && !data) return <><PageHeader title="Overview" /><Section flush><LoadError what="the overview" retry={refetch} /></Section></>;

  const m = data?.metrics;
  const mins = m?.avgSettlementMinutes == null ? null : Number(m.avgSettlementMinutes);
  const net = Number(m?.netFlow24h ?? 0);
  const a = data?.attention;
  const queue = a ? [
    { ...a.payoutFailed, label: 'Payouts that failed', tone: 'danger' as const, href: '/transactions?filter=failed' },
    { ...a.withdrawalsAwaitingPayout, label: 'Sales waiting for a payout', tone: 'warning' as const, href: '/transactions?filter=pending' },
    { ...a.depositsPending, label: 'Purchases waiting for payment', tone: 'neutral' as const, href: '/transactions?filter=pending' },
  ].filter((q) => q.count > 0) : [];
  const checks = data ? [
    ['Database', data.health.databaseStatus], ['Stellar network (Horizon)', data.health.horizonConnectivity], ['Background workers', data.health.workerStatus],
  ] as const : [];
  const down = checks.filter(([, v]) => v === 'down').length;

  return (
    <>
      <PageHeader title="Overview" desc={`${name}, issuing ${assetCode}. Figures refresh every 15 seconds.`} />

      <InkPanel label="Treasury, ready to send to buyers" value={num(data?.treasury.usdc)} unit={assetCode} loading={isLoading}
        figures={[
          { label: 'Net today', value: `${net > 0 ? '+' : ''}${inr(m?.netFlow24h)}` },
          { label: 'Held by customers', value: assetAmt(m?.tokensInCirculation, assetCode) },
          { label: 'Average time to settle', value: mins == null ? '—' : mins < 1 ? 'Under a minute' : `${Math.round(mins)} min` },
        ]} />

      <div className="grid items-start gap-x-14 gap-y-12 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <div className="space-y-12">
          {/* The two questions an operator opens this page with: is anything stuck, and is there float to settle it. */}
          <Section title="Needs attention" flush>
            {isLoading ? <RowsSkeleton rows={2} /> : !queue.length
              ? <p className="flex items-center gap-2.5 pb-2 text-[15px] text-subtle"><CircleCheck className="size-5 text-success" />Nothing is waiting on you.</p>
              : <ul className="divide-y divide-line">{queue.map((q) => (
                <li key={q.label}><Link href={q.href} className="group flex items-center gap-3 py-3.5 -mx-3 px-3 transition-colors hover:bg-surface">
                  <b className={`w-9 text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums ${q.tone === 'danger' ? 'text-danger' : ''}`}>{q.count}</b>
                  <span className="min-w-0 flex-1 text-[15px] font-medium">{q.label}</span>
                  <span className="text-[15px] font-semibold tabular-nums">{inr(q.amount)}</span>
                  <ArrowRight className="size-4 text-subtle transition-transform duration-150 group-hover:translate-x-0.5" />
                </Link></li>))}</ul>}
          </Section>

          <Section title="Money in and out">
            {isLoading ? <Skeleton className="h-80" /> : <FlowChart series={data?.movementSeries ?? []} />}
          </Section>

          <Section title="Recent transactions" flush action={<Link href="/transactions" className={more}>All transactions<ArrowRight className="size-4" /></Link>}>
            {isLoading ? <RowsSkeleton /> : !data?.recent.length ? <Empty title="No transactions yet">They will appear here as soon as a customer starts a purchase or a sale.</Empty> : (
              <Table><THead><TR><TH>Type</TH><TH>Reference</TH><TH>Status</TH><TH className="text-right">Rupees</TH><TH className="hidden text-right md:table-cell">{assetCode}</TH><TH className="hidden text-right lg:table-cell">Started</TH></TR></THead>
                <TBody>{data.recent.map((t) => { const s = txStatus(t.status); return (
                  <TR key={t.id}><TD className="font-medium">{kindLabel(t.kind)}</TD><TD><Mono className="text-subtle">{t.ref}</Mono></TD><TD><Badge tone={s.tone}>{s.label}</Badge></TD>
                    <TNum>{inr(t.inr)}</TNum><TNum className="hidden md:table-cell">{num(t.asset)}</TNum><TNum className="hidden text-subtle lg:table-cell">{t.startedAt ? relativeTime(new Date(t.startedAt).getTime()) : '—'}</TNum></TR>); })}</TBody></Table>)}
          </Section>
        </div>

        <div className="space-y-12">
          <Section title="Treasury" action={<Link href="/treasury" className={more}>Manage<ArrowRight className="size-4" /></Link>}>
            <Rows>
              <Row label="XLM for network fees" loading={isLoading}>{num(data?.treasury.xlm)}</Row>
              <Row label="Rupees collected less paid out" loading={isLoading}>{inr(m?.netFiatCollected)}</Row>
              <Row label="Distribution account" loading={isLoading}><ExplorerLink kind="account" value={data?.reserveAccounts.distribution.address}><Mono>{shortId(data?.reserveAccounts.distribution.address, 4)}</Mono></ExplorerLink></Row>
              <Row label="Issuer account" loading={isLoading}><ExplorerLink kind="account" value={data?.reserveAccounts.issuer.address}><Mono>{shortId(data?.reserveAccounts.issuer.address, 4)}</Mono></ExplorerLink></Row>
            </Rows>
          </Section>

          {data?.rate && (data.rate.xlmUsd || data.rate.usdInr) && (
            <Section title="Reference rates" desc={`From ${data.rate.source ?? 'an unnamed source'}${data.rate.asOf ? `, ${relativeTime(new Date(data.rate.asOf).getTime())}` : ''}.`}>
              <Rows><Row label="1 USD in INR">{inr(data.rate.usdInr)}</Row><Row label="1 XLM in INR">{inr(data.rate.xlmInr)}</Row><Row label="1 XLM in USD">{data.rate.xlmUsd ? `$${data.rate.xlmUsd}` : '—'}</Row></Rows>
            </Section>
          )}

          <Section title="Systems" action={data && (down
            ? <span className="inline-flex items-center gap-1.5 text-sm font-medium text-danger"><CircleAlert className="size-4" />{down} down</span>
            : <span className="inline-flex items-center gap-1.5 text-sm font-medium text-success"><CircleCheck className="size-4" />All checks passing</span>)}>
            {isLoading ? <Skeleton className="h-32" /> : data && (
              <Rows>
                {checks.map(([label, v]) => <Row key={label} label={label}><span className={v === 'down' ? 'text-danger' : ''}>{v === 'up' ? 'Up' : words(v ?? 'unknown')}</span></Row>)}
                <Row label="Identity provider">{words(data.providers.kyc)}</Row><Row label="Rupee collection">{words(data.providers.deposit)}</Row>
                <Row label="Rupee payouts">{data.providers.payout === 'mock' ? 'Simulated' : words(data.providers.payout)}</Row>
              </Rows>)}
          </Section>
        </div>
      </div>
    </>
  );
}
