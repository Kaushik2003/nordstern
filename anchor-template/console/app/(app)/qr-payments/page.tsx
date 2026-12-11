'use client';

import { Fragment, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Globe2, Loader2, RefreshCw } from 'lucide-react';
import { bizGet, bizPost, ApiError } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { dateTime } from '@/lib/format';

// International QR payments (a capability SEPARATE from the INR anchor flow; Stellar testnet only). Monitoring, reconciliation and audited review.
// Payments whose funds left the customer's wallet but did not settle need an owner/admin decision with a reason and a written note; the system never
// promises or triggers a refund.

interface Health { enabled: boolean; provider: string; network: string; counts: Record<string, number>; review: number; stuckOver10Min: number; oldestStuckSec: number; lastReconcile: { at: string; examined: number } | null }
interface Pay { id: string; state: string; customer_id: string; fiat_amount: string; fiat_currency: string; settlement_amount: string | null; country: string; beneficiary: string | null; tx_hash: string | null; provider_order_id: string | null; review_reason: string | null; last_error: string | null; created_at: string; updated_at: string; order_expires_at: string | null; verify_attempts: number }
interface Detail { payment: Pay; events: { at: string; kind: string; from_state: string | null; to_state: string | null; detail: string | null }[] }
interface Review { id: string; reference: string; reason: string; customerId: string; fiatAmount: string; fiatCurrency: string; usdcAmount: string | null; txHash: string | null; providerOrderId: string | null; lastError: string | null; since: string }

const OPEN = ['order_requested', 'order_unknown', 'awaiting_payment', 'submitting', 'submitted', 'submit_unknown', 'onchain_confirmed', 'verifying', 'processing'];
const tone = (s: string): BadgeTone => (s === 'completed' ? 'success' : s === 'needs_review' ? 'danger' : ['failed_unpaid', 'expired_unpaid', 'rejected'].includes(s) ? 'neutral' : s === 'resolved' ? 'info' : 'warning');
const WHY: Record<string, string> = {
  funds_sent_provider_failed: 'The payment is on the ledger but the provider did not settle it. The funds may not be recoverable; no refund is automatic.',
  onchain_mismatch: 'A transaction exists for this order but it is not the exact payment expected. Nothing was sent to the provider for verification.',
  late_payment_onchain: 'The payment landed after the provider order expired. It was not verified automatically.',
  order_recovery_ambiguous: 'Several provider orders match this attempt. Nothing was guessed.',
  order_unknown_unresolved: 'The provider could not be read conclusively for 30 minutes.',
  verify_pending_timeout: 'The provider still cannot see a transaction that the ledger confirms.',
  submitted_not_found: 'Horizon accepted the transaction but it was not found after 5 minutes.',
};
const DECISIONS: [string, string][] = [['refunded_externally', 'Refunded off-platform (provider support / treasury)'], ['confirmed_completed', 'Confirmed delivered to the recipient'], ['closed_no_action', 'Closed, no further action']];
const REASONS = ['support_ticket', 'provider_confirmed', 'customer_contacted', 'verified_on_chain', 'operator_correction'];
const short = (s: string | null, n = 10) => (s ? `${s.slice(0, n)}…${s.slice(-6)}` : '—');

function ReviewCard({ r, refresh }: { r: Review; refresh: () => void }) {
  const [open, setOpen] = useState(false); const [decision, setDecision] = useState('refunded_externally'); const [reason, setReason] = useState('support_ticket'); const [note, setNote] = useState(''); const [err, setErr] = useState<string | null>(null);
  const run = useMutation({ mutationFn: () => bizPost(`/admin/qrpay/payments/${r.id}/resolve`, { decision, reason, note }), onSuccess: refresh, onError: (e) => setErr(e instanceof ApiError ? e.message : 'Failed') });
  return (
    <Card><CardContent className="p-4">
      <div className="flex flex-wrap items-center gap-2"><Badge tone="danger">{r.reason.replace(/_/g, ' ')}</Badge><span className="font-medium text-ink">{r.usdcAmount ?? '?'} USDC → {r.fiatAmount} {r.fiatCurrency}</span><span className="ml-auto text-xs text-subtle">since {dateTime(r.since)} · ref {r.reference}</span></div>
      <p className="mt-1 text-sm text-subtle">{WHY[r.reason] ?? ''}</p>
      <p className="mt-1 break-all font-mono text-[11px] text-subtle">payment {r.id} · customer {r.customerId} · tx {short(r.txHash)} · provider order {short(r.providerOrderId)}{r.lastError ? ` · ${r.lastError}` : ''}</p>
      {!open ? <Button className="mt-3" size="sm" variant="outline" onClick={() => setOpen(true)}>Review</Button> : (
        <div className="mt-3 space-y-2 rounded-xl bg-surface p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <select aria-label="Decision" value={decision} onChange={(e) => setDecision(e.target.value)} className="rounded-lg border border-input bg-background px-2 py-1.5 text-sm">{DECISIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <select aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-lg border border-input bg-background px-2 py-1.5 text-sm">{REASONS.map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}</select>
          </div>
          <input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note explaining the decision (required, 10+ characters)" className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-sm" />
          {err && <p className="text-sm text-[var(--color-danger)]">{err}</p>}
          <div className="flex gap-2"><Button size="sm" variant="brand" disabled={note.trim().length < 10 || run.isPending} onClick={() => run.mutate()}>{run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Record decision'}</Button><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
        </div>
      )}
    </CardContent></Card>
  );
}

export default function QrPaymentsPage() {
  const qc = useQueryClient(); const [filter, setFilter] = useState<'all' | 'open' | 'needs_review' | 'completed' | 'failed'>('all'); const [openId, setOpenId] = useState<string | null>(null);
  const health = useQuery({ queryKey: ['qr-health'], queryFn: () => bizGet<Health>('/admin/qrpay/health'), refetchInterval: 10000, retry: false });
  const list = useQuery({ queryKey: ['qr-list'], queryFn: () => bizGet<{ payments: Pay[] }>('/admin/qrpay/payments?limit=200'), refetchInterval: 10000, retry: false, enabled: !health.isError });
  const reviews = useQuery({ queryKey: ['qr-reviews'], queryFn: () => bizGet<{ reviews: Review[] }>('/admin/qrpay/reviews'), refetchInterval: 15000, retry: false, enabled: !health.isError });
  const detail = useQuery({ queryKey: ['qr-detail', openId], queryFn: () => bizGet<Detail>(`/admin/qrpay/payments/${openId}`), enabled: !!openId });
  const refresh = () => { for (const k of ['qr-health', 'qr-list', 'qr-reviews', 'qr-detail']) qc.invalidateQueries({ queryKey: [k] }); };
  const reconcile = useMutation({ mutationFn: () => bizPost('/admin/qrpay/reconcile'), onSuccess: refresh });
  const rows = (list.data?.payments ?? []).filter((p) => filter === 'all' || (filter === 'open' ? OPEN.includes(p.state) : filter === 'needs_review' ? p.state === 'needs_review' : filter === 'completed' ? p.state === 'completed' : ['failed_unpaid', 'expired_unpaid', 'rejected'].includes(p.state)));

  if (health.isError) return <Card><CardContent className="py-10 text-center text-sm text-subtle">International QR payments are not enabled for this anchor.</CardContent></Card>;
  const h = health.data;
  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div><h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-ink"><Globe2 className="h-6 w-6" /> QR payments</h1>
          <p className="text-sm text-subtle">Pay-abroad payments (Gaian sandbox, Stellar testnet). Separate from INR deposits and withdrawals. Webhooks are optional: reconciliation polls the provider and the ledger.</p></div>
        <Button size="sm" variant="outline" disabled={reconcile.isPending} onClick={() => reconcile.mutate()}>{reconcile.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Reconcile now</Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="health">
        {!h ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />) : <>
          <Card><CardContent className="p-4"><p className="text-xs text-subtle">Provider · network</p><p className="mt-1 font-semibold text-ink">{h.provider} · {h.network}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-subtle">Awaiting review</p><p className={`mt-1 text-2xl font-bold ${h.review ? 'text-[var(--color-danger)]' : 'text-ink'}`}>{h.review}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-subtle">Stuck over 10 minutes</p><p className={`mt-1 text-2xl font-bold ${h.stuckOver10Min ? 'text-[var(--color-warning)]' : 'text-ink'}`}>{h.stuckOver10Min}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-subtle">Last reconciliation</p><p className="mt-1 text-sm font-medium text-ink">{h.lastReconcile ? `${dateTime(h.lastReconcile.at)} · ${h.lastReconcile.examined} checked` : 'not yet on this instance'}</p></CardContent></Card></>}
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-ink">Awaiting a decision {reviews.data ? `(${reviews.data.reviews.length})` : ''}</h2>
        {!reviews.data ? <Skeleton className="h-16" /> : !reviews.data.reviews.length ? <Card><CardContent className="py-6 text-center text-sm text-subtle">Nothing to review.</CardContent></Card> : reviews.data.reviews.map((r) => <ReviewCard key={r.id} r={r} refresh={refresh} />)}
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold text-ink">Payments</h2>
          {(['all', 'open', 'needs_review', 'completed', 'failed'] as const).map((f) => <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 text-xs font-medium ${filter === f ? 'bg-ink text-white' : 'bg-surface text-subtle'}`}>{f.replace('_', ' ')}{h && f !== 'all' ? ` ${f === 'open' ? OPEN.reduce((n, s) => n + (h.counts[s] ?? 0), 0) : f === 'failed' ? (h.counts.failed_unpaid ?? 0) + (h.counts.expired_unpaid ?? 0) + (h.counts.rejected ?? 0) : (h.counts[f] ?? 0)}` : ''}</button>)}
        </div>
        {!list.data ? <Skeleton className="h-40" /> : (
          <Card><CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-subtle"><th className="p-3">Created</th><th>Ref</th><th>State</th><th>Amount</th><th>Recipient</th><th>Tx</th></tr></thead><tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-subtle">No payments.</td></tr>}
              {rows.map((p) => (<Fragment key={p.id}>
                <tr className="cursor-pointer border-b hover:bg-surface" onClick={() => setOpenId(openId === p.id ? null : p.id)}>
                  <td className="p-3 text-xs">{dateTime(p.created_at)}</td><td className="font-mono text-xs">{p.id.slice(0, 8).toUpperCase()}</td><td><Badge tone={tone(p.state)}>{p.state.replace(/_/g, ' ')}</Badge></td>
                  <td>{p.settlement_amount ?? '—'} USDC <span className="text-subtle">→ {p.fiat_amount} {p.fiat_currency}</span></td><td>{p.beneficiary ?? p.country}</td><td className="font-mono text-xs">{short(p.tx_hash, 8)}</td></tr>
                {openId === p.id && <tr className="border-b bg-surface"><td colSpan={6} className="p-3">{!detail.data ? <Skeleton className="h-12" /> : (<>
                  {detail.data.payment.review_reason && <p className="mb-2 text-xs text-[var(--color-danger)]">Review reason: {detail.data.payment.review_reason}</p>}
                  <p className="mb-2 break-all font-mono text-[11px] text-subtle">customer {p.customer_id} · provider order {p.provider_order_id ?? '—'} · verify attempts {p.verify_attempts}{p.last_error ? ` · ${p.last_error}` : ''}</p>
                  <ol className="space-y-1 text-xs">{detail.data.events.map((e, i) => <li key={i} className="flex gap-3"><span className="w-32 shrink-0 text-subtle">{dateTime(e.at)}</span><span className="w-36 shrink-0 font-medium">{e.kind}</span><span className="text-subtle">{[e.from_state && e.to_state ? `${e.from_state} → ${e.to_state}` : e.to_state, e.detail].filter(Boolean).join(' · ')}</span></li>)}</ol></>)}</td></tr>}
              </Fragment>))}
            </tbody></table>
          </CardContent></Card>)}
      </section>
    </div>
  );
}
