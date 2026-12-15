'use client';

import { useState } from 'react';
import { DetailPanel, Empty, Mono, Notice, PanelSection, Row, RowButton, rowClass, Rows, Table, TBody, TD, TH, THead, TNum, TR } from '@nordstern/shared-ui';
import { duration, formatDate, formatDateTime, providerName, words } from '@/lib/format';
import { Status, Tags, TextLink, Two } from '@/components/ui';

// Tables that appear on more than one page.

export interface Job {
  id: string; type: string; status: string; attempts: number; error: string | null; result: unknown;
  startedAt: string | null; finishedAt: string | null; createdAt: string;
  anchorId?: string | null; anchorName?: string | null; anchorSlug?: string | null; organizationName?: string | null;
}
const jobName = (j: Job) => (j.type === 'provision_anchor' ? 'Create anchor' : words(j.type));

export function JobsTable({ jobs, showAnchor }: { jobs: Job[]; showAnchor?: boolean }) {
  const [open, setOpen] = useState<Job | null>(null);
  if (!jobs.length) return <Empty title="No setup runs yet" />;
  const result = open?.result && typeof open.result === 'object' ? Object.entries(open.result) : [];
  return (
    <>
      <Table>
        <THead><TR>{showAnchor && <TH>Anchor</TH>}<TH>Run</TH><TH>Status</TH><TH className="text-right">Attempts</TH><TH>Started</TH><TH className="text-right">Took</TH></TR></THead>
        <TBody>
          {jobs.map((j) => (
            <TR key={j.id} className={rowClass(open?.id === j.id)} onClick={() => setOpen(j)}>
              {showAnchor && <TD><Two a={j.anchorName ?? j.anchorSlug ?? '—'} b={j.organizationName} /></TD>}
              <TD><RowButton>{jobName(j)}</RowButton></TD>
              <TD><Status value={j.status} />{j.error && <span className="mt-1 block max-w-72 truncate text-[13px] text-danger">{j.error}</span>}</TD>
              <TNum>{j.attempts}</TNum>
              <TD className="text-subtle">{j.startedAt ? formatDateTime(j.startedAt) : 'Not started'}</TD>
              <TNum className="text-subtle">{duration(j.startedAt, j.finishedAt)}</TNum>
            </TR>
          ))}
        </TBody>
      </Table>
      {open && (
        <DetailPanel title={jobName(open)} badge={<Status value={open.status} />} subtitle={open.anchorName ?? undefined} onClose={() => setOpen(null)}>
          {open.error && <div className="space-y-3"><Notice tone="danger">{open.error}</Notice><p className="text-sm leading-relaxed text-subtle">You cannot retry from this console yet. Ask an engineer to run it again.</p></div>}
          <PanelSection title="Run"><Rows>
            {open.anchorId && <Row label="Anchor"><TextLink href={`/anchors/${open.anchorId}`}>{open.anchorName ?? open.anchorSlug}</TextLink></Row>}
            <Row label="Attempts">{open.attempts}</Row><Row label="Queued">{formatDateTime(open.createdAt)}</Row>
            <Row label="Started">{open.startedAt ? formatDateTime(open.startedAt) : 'Not started'}</Row><Row label="Finished">{open.finishedAt ? formatDateTime(open.finishedAt) : 'Not finished'}</Row>
            <Row label="ID"><Mono className="break-all">{open.id}</Mono></Row>
          </Rows></PanelSection>
          {result.length > 0 && <PanelSection title="Result"><Rows>{result.map(([k, v]) => <Row key={k} label={words(k)}>{typeof v === 'object' ? <Mono className="break-all">{JSON.stringify(v)}</Mono> : String(v)}</Row>)}</Rows></PanelSection>}
        </DetailPanel>
      )}
    </>
  );
}

export interface SecretRef { id: string; provider: string; secretProvider: string; secretPath: string; keyNames: string[]; lastRotatedAt: string | null; createdAt: string; slug?: string; anchorName?: string | null; organizationName?: string | null }
export function SecretsTable({ refs, showAnchor }: { refs: SecretRef[]; showAnchor?: boolean }) {
  if (!refs.length) return <Empty title="No provider credentials stored" />;
  return (
    <Table>
      <THead><TR><TH>Provider</TH>{showAnchor && <TH>Anchor</TH>}<TH>Keys stored</TH><TH>Where</TH><TH className="text-right">Last replaced</TH></TR></THead>
      <TBody>{refs.map((r) => <TR key={r.id}><TD className="font-medium">{providerName(r.provider)}</TD>{showAnchor && <TD><Two a={r.anchorName ?? r.slug} b={r.organizationName} /></TD>}<TD><Tags items={r.keyNames} /></TD><TD><Mono className="text-subtle">{r.secretPath}</Mono></TD><TD className="text-right text-subtle">{formatDate(r.lastRotatedAt)}</TD></TR>)}</TBody>
    </Table>
  );
}

export interface ApiKey { id: string; name: string; keyPrefix: string; last4: string; scopes: string[]; status: string; lastUsedAt: string | null; organizationName?: string | null; createdByEmail?: string | null }
export function ApiKeysTable({ keys, showOrg }: { keys: ApiKey[]; showOrg?: boolean }) {
  if (!keys.length) return <Empty title="No API keys" />;
  return (
    <Table>
      <THead><TR><TH>Name</TH><TH>Key</TH>{showOrg && <TH>Organisation</TH>}<TH>Can do</TH><TH>Status</TH><TH className="text-right">Last used</TH></TR></THead>
      <TBody>{keys.map((k) => <TR key={k.id}><TD><Two a={k.name} b={k.createdByEmail} /></TD><TD><Mono>{k.keyPrefix}…{k.last4}</Mono></TD>{showOrg && <TD className="text-subtle">{k.organizationName ?? '—'}</TD>}<TD className="text-subtle">{(k.scopes ?? []).map(words).join(', ') || 'Nothing'}</TD><TD><Status value={k.status} /></TD><TD className="text-right text-subtle">{formatDate(k.lastUsedAt)}</TD></TR>)}</TBody>
    </Table>
  );
}
