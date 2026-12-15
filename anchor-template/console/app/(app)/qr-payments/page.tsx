'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { bizGet, bizPost } from '@/lib/api';
import { dateTime, words } from '@/lib/format';
import { DecisionCard } from '@/components/decision-card';
import { DetailPanel, PanelSection } from '@/components/detail-panel';
import { ExplorerLink } from '@/components/explorer-link';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowsSkeleton, Skeleton } from '@/components/ui/skeleton';
import { RowButton, rowClass, Table, TBody, TD, TH, THead, TNum, TR } from '@/components/ui/table';
import { Empty, errorText, Field, Mono, NOTE_MIN, NoteField, Notice, PageHeader, Row, Rows, Section, Segmented, Select } from '@/components/ui/kit';

// International QR payments (a capability SEPARATE from the INR anchor flow; Stellar testnet only). Monitoring, reconciliation and audited review.
// Payments whose funds left the customer's wallet but did not settle need an owner/admin decision with a reason and a written note; the system never
// promises or triggers a refund.

interface Health { enabled: boolean; provider: string; network: string; counts: Record<string, number>; review: number; stuckOver10Min: number; oldestStuckSec: number; lastReconcile: { at: string; examined: number } | null }
interface Pay { id: string; state: string; customer_id: string; fiat_amount: string; fiat_currency: string; settlement_amount: string | null; country: string; beneficiary: string | null; tx_hash: string | null; provider_order_id: string | null; review_reason: string | null; last_error: string | null; created_at: string; updated_at: string; order_expires_at: string | null; verify_attempts: number }
interface Detail { payment: Pay; events: { at: string; kind: string; from_state: string | null; to_state: string | null; detail: string | null }[] }
interface Review { id: string; reference: string; reason: string; customerId: string; fiatAmount: string; fiatCurrency: string; usdcAmount: string | null; txHash: string | null; providerOrderId: string | null; lastError: string | null; since: string }

const OPEN = ['order_requested', 'order_unknown', 'awaiting_payment', 'submitting', 'submitted', 'submit_unknown', 'onchain_confirmed', 'verifying', 'processing'];
const UNPAID = ['failed_unpaid', 'expired_unpaid', 'rejected'];
const tone = (s: string): BadgeTone => (s === 'completed' ? 'success' : s === 'needs_review' ? 'warning' : UNPAID.includes(s) ? 'neutral' : s === 'resolved' ? 'info' : 'warning');
const WHY: Record<string, string> = {
  funds_sent_provider_failed: 'The payment is on the ledger but the provider did not settle it. The funds may not be recoverable; no refund is automatic.',
  onchain_mismatch: 'A transaction exists for this order but it is not the exact payment expected. Nothing was sent to the provider for verification.',
  late_payment_onchain: 'The payment landed after the provider order expired. It was not verified automatically.',
  order_recovery_ambiguous: 'Several provider orders match this attempt. Nothing was guessed.',
  order_unknown_unresolved: 'The provider could not be read conclusively for 30 minutes.',
  verify_pending_timeout: 'The provider still cannot see a transaction that the ledger confirms.',
  submitted_not_found: 'The network accepted the transaction but it was not found after 5 minutes.',
};
const DECISIONS: [string, string][] = [['refunded_externally', 'Refunded outside NordStern'], ['confirmed_completed', 'Confirmed delivered to the recipient'], ['closed_no_action', 'Closed, no further action']];
const REASONS = ['support_ticket', 'provider_confirmed', 'customer_contacted', 'verified_on_chain', 'operator_correction'];
const FILTERS = [
  { key: 'all', label: 'All', has: () => true }, { key: 'open', label: 'In progress', has: (s: string) => OPEN.includes(s) },
  { key: 'needs_review', label: 'Needs review', has: (s: string) => s === 'needs_review' }, { key: 'completed', label: 'Completed', has: (s: string) => s === 'completed' },
  { key: 'failed', label: 'Not paid', has: (s: string) => UNPAID.includes(s) },
] as const;
const fiat = (v: string) => Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const short = (s: string | null, n = 8) => (s ? `${s.slice(0, n)}…${s.slice(-6)}` : '—');

function ReviewCard({ r, refresh }: { r: Review; refresh: () => void }) {
  const [decision, setDecision] = useState('refunded_externally');
  const [reason, setReason] = useState('support_ticket');
  const [note, setNote] = useState('');
  const run = useMutation({ mutationFn: () => bizPost(`/admin/qrpay/payments/${r.id}/resolve`, { decision, reason, note }), onSuccess: refresh });
  return (
    <DecisionCard badge={<Badge tone="danger">{words(r.reason)}</Badge>} title={`${r.usdcAmount ?? 'Unknown'} USDC for ${fiat(r.fiatAmount)} ${r.fiatCurrency}`} why={WHY[r.reason] ?? ''} action="Review"
      facts={[
        ['Reference', <Mono key="r">{r.reference}</Mono>], ['Waiting since', dateTime(r.since)], ['Customer', <Mono key="c">{r.customerId}</Mono>],
        ['Stellar transaction', <ExplorerLink key="h" kind="tx" value={r.txHash}><Mono>{short(r.txHash)}</Mono></ExplorerLink>], ['Provider order', <Mono key="p">{short(r.providerOrderId)}</Mono>], ['Provider said', r.lastError ?? '—'],
      ]}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Decision"><Select value={decision} onChange={(e) => setDecision(e.target.value)}>{DECISIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((x) => <option key={x} value={x}>{words(x)}</option>)}</Select></Field>
      </div>
      <NoteField value={note} onChange={setNote} label="Why are you making this decision?" />
      {run.isError && <Notice tone="danger">{errorText(run.error, 'The decision was not recorded.')}</Notice>}
      <Button disabled={note.trim().length < NOTE_MIN} busy={run.isPending} onClick={() => run.mutate()}>Record decision</Button>
    </DecisionCard>
  );
}

export default function QrPaymentsPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const health = useQuery({ queryKey: ['qr-health'], queryFn: () => bizGet<Health>('/admin/qrpay/health'), refetchInterval: 10000, retry: false });
  const list = useQuery({ queryKey: ['qr-list'], queryFn: () => bizGet<{ payments: Pay[] }>('/admin/qrpay/payments?limit=200'), refetchInterval: 10000, retry: false, enabled: !health.isError });
  const reviews = useQuery({ queryKey: ['qr-reviews'], queryFn: () => bizGet<{ reviews: Review[] }>('/admin/qrpay/reviews'), refetchInterval: 15000, retry: false, enabled: !health.isError });
  const refresh = () => { for (const k of ['qr-health', 'qr-list', 'qr-reviews', 'qr-detail']) qc.invalidateQueries({ queryKey: [k] }); };
  const reconcile = useMutation({ mutationFn: () => bizPost('/admin/qrpay/reconcile'), onSuccess: refresh });

  if (health.isError) return <><PageHeader title="QR payments" /><Section flush><Empty title="Not switched on for this anchor">QR payments let customers pay shops abroad from their USDC balance. This anchor does not offer them.</Empty></Section></>;

  const h = health.data;
  const active = FILTERS.find((f) => f.key === filter)!;
  const rows = (list.data?.payments ?? []).filter((p) => active.has(p.state));
  const total = (has: (s: string) => boolean) => h && Object.entries(h.counts).reduce((n, [s, c]) => n + (has(s) ? c : 0), 0);
  const facts: [string, React.ReactNode, string?][] = h ? [
    ['Needs review', h.review, ''], ['Stuck over 10 minutes', h.stuckOver10Min, h.stuckOver10Min ? 'text-warning' : ''],
    ['Last reconciled', h.lastReconcile ? `${dateTime(h.lastReconcile.at)}, ${h.lastReconcile.examined} checked` : 'Not yet'], ['Provider', `${words(h.provider)}, ${h.network}`],
  ] : [];

  return (
    <>
      <PageHeader title="QR payments" desc="Customers paying shops abroad from USDC. This runs on the provider's sandbox and Stellar testnet, separate from rupee purchases and sales.">
        <Button variant="outline" size="sm" busy={reconcile.isPending} onClick={() => reconcile.mutate()}>{!reconcile.isPending && <RefreshCw className="size-4" />}Reconcile now</Button>
      </PageHeader>
      {reconcile.isError && <Notice tone="danger" className="mb-5">{errorText(reconcile.error, 'Reconciliation did not run.')}</Notice>}
      <dl data-testid="health" className="mb-12 grid grid-cols-2 gap-x-8 gap-y-4 border-y border-line py-5 text-sm lg:grid-cols-4">
        {h ? facts.map(([k, v, cls]) => <div key={k}><dt className="text-subtle">{k}</dt><dd className={`mt-0.5 text-[15px] font-semibold tabular-nums ${cls ?? ''}`}>{v}</dd></div>) : [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11" />)}
      </dl>

      <div className="space-y-12">
        <Section title={`Waiting for a decision${reviews.data?.reviews.length ? ` (${reviews.data.reviews.length})` : ''}`} flush>
          {!reviews.data ? <RowsSkeleton rows={2} /> : !reviews.data.reviews.length ? <Empty title="Nothing to review" /> : reviews.data.reviews.map((r) => <ReviewCard key={r.id} r={r} refresh={refresh} />)}
        </Section>
        <Section title="Payments" flush action={<Segmented label="Show" value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ key: f.key, label: f.label, count: f.key === 'all' ? undefined : total(f.has) }))} />}>
          {!list.data ? <RowsSkeleton /> : !rows.length ? <Empty title="No payments here" /> : (
            <Table><THead><TR><TH>Reference</TH><TH>Status</TH><TH>Recipient</TH><TH className="text-right">Paid</TH><TH className="text-right">Shop receives</TH><TH>Created</TH></TR></THead>
              <TBody>{rows.map((p) => (
                <TR key={p.id} onClick={() => setOpenId(p.id)} className={rowClass(openId === p.id)}>
                  <TD><RowButton><Mono>{p.id.slice(0, 8).toUpperCase()}</Mono></RowButton></TD><TD><Badge tone={tone(p.state)}>{words(p.state)}</Badge></TD><TD>{p.beneficiary ?? p.country}</TD>
                  <TNum>{p.settlement_amount ? `${p.settlement_amount} USDC` : '—'}</TNum><TNum>{fiat(p.fiat_amount)} {p.fiat_currency}</TNum><TD className="text-subtle">{dateTime(p.created_at)}</TD>
                </TR>))}</TBody></Table>)}
        </Section>
      </div>
      {openId && <PaymentDetail id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function PaymentDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, isError } = useQuery({ queryKey: ['qr-detail', id], queryFn: () => bizGet<Detail>(`/admin/qrpay/payments/${id}`) });
  const p = data?.payment;
  return (
    <DetailPanel onClose={onClose} title="QR payment" subtitle={<Mono>{id.slice(0, 8).toUpperCase()}</Mono>} badge={p && <Badge tone={tone(p.state)}>{words(p.state)}</Badge>}>
      {isError ? <Notice tone="danger">We could not load this payment.</Notice> : !p ? <RowsSkeleton /> : (<>
        {p.review_reason && <Notice tone="danger">{WHY[p.review_reason] ?? words(p.review_reason)}</Notice>}
        <PanelSection title="Payment"><Rows>
          <Row label="Paid">{p.settlement_amount ? `${p.settlement_amount} USDC` : '—'}</Row><Row label="Shop receives">{fiat(p.fiat_amount)} {p.fiat_currency}</Row><Row label="Recipient">{p.beneficiary ?? '—'}</Row><Row label="Country">{p.country}</Row>
          <Row label="Customer"><Mono className="break-all">{p.customer_id}</Mono></Row><Row label="Provider order"><Mono className="break-all">{p.provider_order_id ?? '—'}</Mono></Row>
          <Row label="Stellar transaction"><ExplorerLink kind="tx" value={p.tx_hash}><Mono>{short(p.tx_hash)}</Mono></ExplorerLink></Row>
          <Row label="Verification attempts">{p.verify_attempts}</Row>{p.last_error && <Row label="Last error">{p.last_error}</Row>}
        </Rows></PanelSection>
        <PanelSection title="History"><ol className="divide-y divide-line">{data.events.map((e, i) => (
          <li key={i} className="py-2.5 text-sm first:pt-0"><div className="flex justify-between gap-4"><span className="font-medium">{words(e.to_state ?? e.kind)}</span><time className="shrink-0 text-subtle">{dateTime(e.at)}</time></div>{e.detail && <p className="mt-0.5 break-words text-subtle">{e.detail}</p>}</li>))}</ol></PanelSection>
      </>)}
    </DetailPanel>
  );
}
