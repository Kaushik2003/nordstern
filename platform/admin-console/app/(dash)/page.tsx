'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { InkPanel, PageHeader, Row, Rows, Section, Table, TBody, TD, TH, THead, TR } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { timeAgo, words } from '@/lib/format';
import { Listing, Refresh, TextLink } from '@/components/ui';

type Counts = Record<string, number>;
interface Overview {
  applications: Counts; anchors: Counts; provisioningJobs: Counts; customerKyc: Counts;
  totals: { organizations: number; users: number; customers: number; wallets: number; activeApiKeys: number };
  recentActivity: { id: string; action: string; actorType: string | null; resourceType: string | null; createdAt: string; actorEmail: string | null }[];
}

export default function OverviewPage() {
  const state = useAdminData<Overview>('/admin/overview');
  const { data: d, loading, reload } = state;
  const total = (m?: Counts) => Object.values(m ?? {}).reduce((a, b) => a + b, 0);
  const work = [
    { n: d?.applications.applied ?? 0, label: 'Applications to review', href: '/applications', tone: 'warning' as const },
    { n: d?.anchors.error ?? 0, label: 'Anchors that failed to set up', href: '/anchors', tone: 'danger' as const },
    { n: d?.provisioningJobs.failed ?? 0, label: 'Setup runs that failed', href: '/provisioning', tone: 'danger' as const },
  ].filter((w) => w.n);
  const v = (n?: number) => (d ? (n ?? 0).toLocaleString('en-IN') : '—');

  return (
    <>
      <PageHeader title="Overview" desc="Applications, anchors and accounts across NordStern."><Refresh onClick={() => void reload()} busy={loading} /></PageHeader>
      <InkPanel label="Anchors running" value={v(d?.anchors.active)} unit={d ? `of ${v(total(d.anchors))}` : undefined} loading={!d}
        figures={[{ label: 'Customers', value: v(d?.totals.customers) }, { label: 'Organisations', value: v(d?.totals.organizations) }, { label: 'Operators', value: v(d?.totals.users) }]} />
      <div className="grid grid-cols-1 items-start gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
        <div className="space-y-12">
          <Section title="Needs attention" flush>
            <Listing state={state} what="the overview" count={work.length} empty={{ title: 'Nothing is waiting on the team' }}>
              <ul className="divide-y divide-line">
                {work.map((w) => (
                  <li key={w.href}><Link href={w.href} className="flex items-center -mx-3 gap-3 px-3 py-3.5 text-[15px] font-medium transition-colors hover:bg-surface"><b className={`w-9 text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums ${w.tone === 'danger' ? 'text-danger' : ''}`}>{v(w.n)}</b><span className="flex-1">{w.label}</span><ArrowRight className="size-4 text-subtle" aria-hidden /></Link></li>
                ))}
              </ul>
            </Listing>
          </Section>
          <Section title="Recent activity" action={<TextLink href="/audit">Audit log</TextLink>} flush>
            <Listing state={state} what="recent activity" count={d?.recentActivity.length ?? 0} empty={{ title: 'Nothing recorded yet', body: 'Approvals, launches and key changes will be listed here.' }}>
              <Table>
                <THead><TR><TH>What happened</TH><TH>Who</TH><TH className="text-right">When</TH></TR></THead>
                <TBody>{d?.recentActivity.map((r) => <TR key={r.id}><TD className="font-medium">{words(r.action)}</TD><TD className="text-subtle">{r.actorEmail ?? words(r.actorType ?? 'system')}</TD><TD className="text-right text-subtle">{timeAgo(r.createdAt)}</TD></TR>)}</TBody>
              </Table>
            </Listing>
          </Section>
        </div>
        <div className="space-y-12">
          <Section title="Anchors" action={<TextLink href="/anchors">See all</TextLink>}>
            <Rows><Row label="Setting up">{v(d?.anchors.provisioning)}</Row><Row label="Setup failed">{v(d?.anchors.error)}</Row><Row label="Suspended">{v(d?.anchors.suspended)}</Row><Row label="Not launched">{v(d?.anchors.draft)}</Row></Rows>
          </Section>
          <Section title="Customer identity checks">
            <Rows><Row label="Approved">{v(d?.customerKyc.approved)}</Row><Row label="In progress">{v(d?.customerKyc.pending)}</Row><Row label="Declined">{v(d?.customerKyc.declined)}</Row><Row label="Not started">{v(d?.customerKyc.unverified)}</Row></Rows>
          </Section>
          <Section title="Accounts">
            <Rows><Row label="Linked wallets">{v(d?.totals.wallets)}</Row><Row label="Active API keys">{v(d?.totals.activeApiKeys)}</Row></Rows>
          </Section>
        </div>
      </div>
    </>
  );
}
