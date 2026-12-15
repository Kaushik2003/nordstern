'use client';

import { use } from 'react';
import { LoadError, Mono, PageHeader, Row, Rows, RowsSkeleton, Section } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { formatDateTime, words } from '@/lib/format';
import { Back, NetworkBadge, Status, TextLink } from '@/components/ui';
import { JobsTable, SecretsTable, type Job, type SecretRef } from '@/components/tables';

interface AnchorDetail {
  id: string; name: string; slug: string; status: string; network: string; branding: Record<string, string>; createdAt: string; updatedAt: string;
  organizationId: string; organizationName: string | null; projectName: string | null; environment: string | null; jobs: Job[]; secrets: SecretRef[];
}
const BRAND: Record<string, string> = { displayName: 'Name customers see', supportEmail: 'Support email', websiteUrl: 'Website', logoUrl: 'Logo' };

export default function AnchorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: a, error, reload } = useAdminData<AnchorDetail>(`/admin/anchors/${id}`);
  const brand = Object.entries(a?.branding ?? {}).filter(([, v]) => v);

  return (
    <>
      <Back href="/anchors">All anchors</Back>
      {error ? <Section flush><LoadError what="this anchor" retry={() => void reload()} /></Section> : !a ? <Section flush><RowsSkeleton /></Section> : (
        <>
          <PageHeader title={a.name} desc={a.slug}><NetworkBadge value={a.network} /><Status value={a.status} /></PageHeader>
          <div className="space-y-12">
            <div className="grid grid-cols-1 items-start gap-x-14 gap-y-12 lg:grid-cols-2">
              <Section title="Details"><Rows>
                <Row label="Organisation"><TextLink href={`/organizations/${a.organizationId}`}>{a.organizationName ?? 'Open'}</TextLink></Row>
                <Row label="Project">{[a.projectName, a.environment && words(a.environment)].filter(Boolean).join(', ') || '—'}</Row>
                <Row label="Created">{formatDateTime(a.createdAt)}</Row>
                <Row label="Last changed">{formatDateTime(a.updatedAt)}</Row>
                <Row label="ID"><Mono className="break-all">{a.id}</Mono></Row>
              </Rows></Section>
              <Section title="How customers see it">
                {brand.length === 0 ? <p className="text-sm text-subtle">The founder kept the NordStern defaults.</p> : (
                  <Rows>{brand.map(([k, v]) => (
                    <Row key={k} label={BRAND[k] ?? words(k)}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {k === 'logoUrl' ? <img src={v} alt={`${a.name} logo`} className="ml-auto size-10 rounded-lg border border-line object-contain" /> : v}
                    </Row>
                  ))}</Rows>
                )}
              </Section>
            </div>
            <Section title="Setup runs" desc="Each attempt to create this anchor, newest first." flush><JobsTable jobs={a.jobs} /></Section>
            <Section title="Provider credentials" desc="Which keys are stored, never their values." flush><SecretsTable refs={a.secrets} /></Section>
          </div>
        </>
      )}
    </>
  );
}
