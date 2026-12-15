'use client';

import { Badge, ConfirmButton, DetailPanel, Mono, Notice, PanelSection, Row, Rows } from '@nordstern/shared-ui';
import { formatDateTime, words } from '@/lib/format';
import { Status } from '@/components/ui';

// The payload is open JSON. Known fields get a label here; anything else submitted still shows,
// under "Also submitted", so a new field is never lost.
type Payload = Record<string, unknown>;
export interface Application { id: string; profile: Payload & { legalEntityName?: string; contactPerson?: string; businessEmail?: string }; product: Payload & { mode?: string }; status: string; createdAt: string }
export interface Invitation { id: string; email: string; applicationId: string | null; expiresAt: string; usedAt: string | null; createdAt: string }

const PROFILE: Record<string, string> = { contactPerson: 'Contact', businessEmail: 'Email', corporateWebsiteUrl: 'Website', businessRegistrationStatus: 'Registration', companyRegistrationNumber: 'Registration number', country: 'Country', targetMarkets: 'Markets', supportedFiat: 'Currency' };
const PRODUCT: Record<string, string> = { supportedRails: 'Customers pay by', minTransactionBound: 'Smallest order', maxTransactionBound: 'Largest order', flatFeeValue: 'Planned flat fee', percentageFeeValue: 'Planned percentage fee' };
const HANDLED = ['legalEntityName', 'mode', 'feeArchitectureType'];
const blank = (v: unknown) => v == null || v === '' || (Array.isArray(v) && !v.length);

function show(key: string, v: unknown, currency: string): React.ReactNode {
  if (blank(v)) return <span className="font-normal text-subtle">Not given</span>;
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return <Mono>{JSON.stringify(v)}</Mono>;
  const s = String(v);
  if (key === 'businessRegistrationStatus') return words(s);
  if (key === 'percentageFeeValue') return `${s}%`;
  if (['minTransactionBound', 'maxTransactionBound', 'flatFeeValue'].includes(key)) return `${new Intl.NumberFormat('en-IN').format(Number(s))} ${currency}`;
  if (/^https?:\/\//.test(s)) return <a href={s} target="_blank" rel="noreferrer" className="text-brand-700 underline-offset-4 hover:underline">{s.replace(/^https?:\/\//, '')}</a>;
  return s;
}

/** Where an application stands, including what happened to its invitation. */
export function InviteBadge({ app, invite }: { app: Application; invite?: Invitation }) {
  if (app.status !== 'approved' || !invite) return <Status value={app.status} />;
  if (invite.usedAt) return <Badge tone="success">Launched</Badge>;
  return new Date(invite.expiresAt) < new Date() ? <Badge tone="warning">Invitation expired</Badge> : <Badge tone="info">Invited</Badge>;
}

export function ApplicationPanel({ app, invite, busy, error, onDecide, onClose }: { app: Application; invite?: Invitation; busy: boolean; error: string; onDecide: (a: 'approve' | 'reject') => void; onClose: () => void }) {
  const p: Payload = app.profile ?? {}, d: Payload = app.product ?? {};
  const currency = String(p.supportedFiat ?? 'INR');
  const name = app.profile?.legalEntityName || 'this business';
  const rows = (o: Payload, labels: Record<string, string>) => Object.entries(labels).filter(([k]) => k in o && !(k.endsWith('FeeValue') && blank(o[k]))).map(([k, label]) => <Row key={k} label={label}>{show(k, o[k], currency)}</Row>);
  const extra = Object.entries({ ...p, ...d }).filter(([k, v]) => !(k in PROFILE) && !(k in PRODUCT) && !HANDLED.includes(k) && !blank(v));

  return (
    <DetailPanel title={app.profile?.legalEntityName || 'No business name'} badge={<InviteBadge app={app} invite={invite} />} subtitle={`Received ${formatDateTime(app.createdAt)}`} onClose={onClose}
      footer={app.status === 'applied' && (
        <div className="space-y-3">
          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <ConfirmButton busy={busy} title={`Approve ${name}?`} confirm="Approve and send link" onConfirm={() => onDecide('approve')} body={<>We will email {app.profile?.businessEmail ?? 'the applicant'} a link to launch an anchor on {d.mode === 'production' ? 'mainnet, after a further review' : 'testnet'}.</>}>Approve</ConfirmButton>
            <ConfirmButton variant="outline" busy={busy} title={`Reject ${name}?`} confirm="Reject application" confirmVariant="destructive" onConfirm={() => onDecide('reject')} body="We will email them that the application was not approved. You cannot reopen it from this console.">Reject</ConfirmButton>
          </div>
        </div>
      )}>
      <PanelSection title="Business"><Rows>{rows(p, PROFILE)}</Rows></PanelSection>
      <PanelSection title="Planned anchor"><Rows><Row label="Network">{d.mode === 'production' ? 'Mainnet, real money' : 'Testnet, no real money'}</Row>{rows(d, PRODUCT)}</Rows></PanelSection>
      {invite && <PanelSection title="Invitation"><Rows><Row label="Sent to">{invite.email}</Row><Row label={invite.usedAt ? 'Used' : 'Expires'}>{formatDateTime(invite.usedAt ?? invite.expiresAt)}</Row></Rows></PanelSection>}
      {extra.length > 0 && <PanelSection title="Also submitted"><Rows>{extra.map(([k, v]) => <Row key={k} label={words(k)}>{show(k, v, currency)}</Row>)}</Rows></PanelSection>}
      <PanelSection title="Reference"><Mono className="break-all text-subtle">{app.id}</Mono></PanelSection>
    </DetailPanel>
  );
}
