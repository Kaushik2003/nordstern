'use client';

import { use } from 'react';
import { Empty, LoadError, Mono, PageHeader, Row, Rows, RowsSkeleton, Section, Table, TBody, TD, TH, THead, TR } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { formatDate, words } from '@/lib/format';
import { Back, NetworkBadge, Status, TextLink, Two } from '@/components/ui';
import { ApiKeysTable, type ApiKey } from '@/components/tables';

interface OrgDetail {
  id: string; name: string; slug: string; website: string | null; country: string | null; teamSize: string | null; primaryGoal: string | null; status: string; createdAt: string;
  members: { id: string; role: string; email: string; fullName: string | null; lastLoginAt: string | null; userStatus: string }[];
  projects: { id: string; name: string; slug: string; environment: string }[];
  anchors: { id: string; name: string; slug: string; status: string; network: string }[];
  apiKeys: ApiKey[];
}

export default function OrganizationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: o, error, reload } = useAdminData<OrgDetail>(`/admin/organizations/${id}`);
  return (
    <>
      <Back href="/organizations">All organisations</Back>
      {error ? <Section flush><LoadError what="this organisation" retry={() => void reload()} /></Section> : !o ? <Section flush><RowsSkeleton /></Section> : (
        <>
          <PageHeader title={o.name} desc={o.slug}><Status value={o.status} /></PageHeader>
          <div className="grid grid-cols-1 items-start gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
            <div className="space-y-12">
              <Section title="Anchors" flush>
                {o.anchors.length === 0 ? <Empty title="No anchors yet" /> : <Table><THead><TR><TH>Anchor</TH><TH>Network</TH><TH className="text-right">Status</TH></TR></THead><TBody>{o.anchors.map((a) => <TR key={a.id}><TD><TextLink href={`/anchors/${a.id}`}>{a.name}</TextLink><span className="block text-[13px] text-subtle">{a.slug}</span></TD><TD><NetworkBadge value={a.network} /></TD><TD className="text-right"><Status value={a.status} /></TD></TR>)}</TBody></Table>}
              </Section>
              <Section title="Members" flush>
                {o.members.length === 0 ? <Empty title="No members" /> : <Table><THead><TR><TH>Person</TH><TH>Role</TH><TH>Account</TH><TH className="text-right">Last sign-in</TH></TR></THead><TBody>{o.members.map((m) => <TR key={m.id}><TD>{m.fullName ? <Two a={m.fullName} b={m.email} /> : <Two a={m.email} />}</TD><TD>{words(m.role)}</TD><TD><Status value={m.userStatus} /></TD><TD className="text-right text-subtle">{formatDate(m.lastLoginAt)}</TD></TR>)}</TBody></Table>}
              </Section>
              <Section title="API keys" desc="Only the start and end of each key is kept." flush><ApiKeysTable keys={o.apiKeys} /></Section>
            </div>
            <Section title="Details"><Rows>
              <Row label="Website">{o.website ? <a href={o.website} target="_blank" rel="noreferrer" className="text-brand-700 underline-offset-4 hover:underline">{o.website.replace(/^https?:\/\//, '')}</a> : '—'}</Row>
              <Row label="Country">{o.country ?? '—'}</Row><Row label="Team size">{o.teamSize ?? '—'}</Row><Row label="Goal">{o.primaryGoal ?? '—'}</Row>
              <Row label="Projects">{o.projects.map((p) => `${p.name} (${words(p.environment).toLowerCase()})`).join(', ') || '—'}</Row>
              <Row label="Created">{formatDate(o.createdAt)}</Row><Row label="ID"><Mono className="break-all">{o.id}</Mono></Row>
            </Rows></Section>
          </div>
        </>
      )}
    </>
  );
}
