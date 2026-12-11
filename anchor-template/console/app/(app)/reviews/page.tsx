'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Scale } from 'lucide-react';
import { bizGet, bizPost, ApiError } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { dateTime } from '@/lib/format';

// Withdrawal payments the system will NOT pay automatically. Deciding needs an owner/admin, a coded reason and a written
// note; every decision is audit-logged server-side. Excess/duplicate funds are a SEPARATE ledger: they are never part of
// the agreed payout.

interface Review { operationId: string; hash: string; transactionId: string; classification: string; receivedUsdc: string; paidAt: string; quotedUsdc: string | null; quotedInr: string | null; quoteExpiresAt: string | null }
interface Excess { id: string; operationId: string; hash: string; transactionId: string; kind: 'overpaid' | 'duplicate'; excessUsdc: string; receivedUsdc: string; paidAt: string }
interface Unmatched { operationId: string; hash: string; memo: string | null; amountUsdc: string; paidAt: string }

const WHY: Record<string, string> = {
  late: 'Included on-chain AFTER the quote expired. Approving pays the locked amount.',
  partial: 'Less USDC than quoted. There is no agreed rate for this amount: you must enter the INR to pay.',
  overpaid: 'More USDC than quoted. Approving pays only the quoted amount; the surplus is tracked under Excess funds.',
  before_quote: 'Included before the rate was locked. Enter the INR to pay, if you approve.',
  no_quote: 'Funds received for a withdrawal that was never rate-locked. Enter the INR to pay, if you approve.',
};
const needsAmount = (c: string) => c === 'partial' || c === 'before_quote' || c === 'no_quote';
const REASONS = ['customer_contacted', 'amount_verified_on_chain', 'rate_agreed_with_customer', 'late_goodwill', 'funds_not_received', 'duplicate_request', 'operator_correction', 'other'];
const tone = (c: string): BadgeTone => (c === 'late' || c === 'overpaid' ? 'warning' : c === 'duplicate' ? 'info' : 'danger');
const short = (s: string) => `${s.slice(0, 8)}…${s.slice(-6)}`;

function ReviewCard({ r, refresh }: { r: Review; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('amount_verified_on_chain');
  const [note, setNote] = useState('');
  const [inrAmount, setInr] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (action: 'approve' | 'reject') => bizPost(`/admin/withdrawal-reviews/${encodeURIComponent(r.operationId)}/resolve`, { action, reason, note, ...(inrAmount ? { inrAmount } : {}) }),
    onSuccess: refresh, onError: (e) => setErr(e instanceof ApiError ? e.message : 'Failed'),
  });
  const ready = note.trim().length >= 10 && (!needsAmount(r.classification) || inrAmount !== '');
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={tone(r.classification)}>{r.classification.replace('_', ' ')}</Badge>
          <span className="font-medium text-ink">{r.receivedUsdc} USDC received</span>
          {r.quotedUsdc && <span className="text-sm text-subtle">· quoted {r.quotedUsdc} USDC → ₹{r.quotedInr}</span>}
          <span className="ml-auto text-xs text-subtle">included {dateTime(r.paidAt)}{r.quoteExpiresAt ? ` · quote expired ${dateTime(r.quoteExpiresAt)}` : ''}</span>
        </div>
        <p className="mt-1 text-sm text-subtle">{WHY[r.classification] ?? ''}</p>
        <p className="mt-1 break-all font-mono text-[11px] text-subtle">withdrawal {r.transactionId} · tx {short(r.hash)} · op {r.operationId}</p>
        {!open ? <Button className="mt-3" size="sm" variant="outline" onClick={() => setOpen(true)}>Review</Button> : (
          <div className="mt-3 space-y-2 rounded-xl bg-surface p-3">
            <div className="grid gap-2 sm:grid-cols-[14rem_1fr]">
              <select value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-lg border border-input bg-background px-2 py-1.5 text-sm">
                {REASONS.map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
              </select>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note explaining the decision (required, 10+ characters)" className="rounded-lg border border-input bg-background px-3 py-1.5 text-sm" />
            </div>
            {(needsAmount(r.classification) || r.classification === 'late') && (
              <label className="block text-sm"><span className="text-subtle">{needsAmount(r.classification) ? 'INR to pay (required: no agreed rate)' : 'INR to pay (optional: blank = the locked amount)'}</span>
                <input value={inrAmount} onChange={(e) => setInr(e.target.value)} inputMode="decimal" placeholder="e.g. 927.20" className="mt-1 block w-48 rounded-lg border border-input bg-background px-3 py-1.5 text-sm" />
              </label>
            )}
            {err && <p className="text-sm text-[var(--color-danger)]">{err}</p>}
            <div className="flex gap-2">
              <Button size="sm" variant="brand" disabled={!ready || run.isPending} onClick={() => run.mutate('approve')}>{run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Approve payout</Button>
              <Button size="sm" variant="outline" disabled={note.trim().length < 10 || run.isPending} onClick={() => run.mutate('reject')}>Reject (do not pay)</Button>
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ExcessCard({ x, refresh }: { x: Excess; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('operator_correction');
  const [note, setNote] = useState('');
  const [refundTxHash, setHash] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (disposition: 'refunded' | 'retained') => bizPost(`/admin/withdrawal-excess/${x.id}/resolve`, { disposition, reason, note, ...(disposition === 'refunded' ? { refundTxHash } : {}) }),
    onSuccess: refresh, onError: (e) => setErr(e instanceof ApiError ? e.message : 'Failed'),
  });
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={x.kind === 'duplicate' ? 'info' : 'warning'}>{x.kind}</Badge>
          <span className="font-medium text-ink">{x.excessUsdc} USDC to return or retain</span>
          <span className="ml-auto text-xs text-subtle">included {dateTime(x.paidAt)}</span>
        </div>
        <p className="mt-1 text-sm text-subtle">{x.kind === 'duplicate' ? 'A second payment for a withdrawal that was already funded. It is never paid out.' : `Surplus above the quoted amount (received ${x.receivedUsdc}).`}</p>
        <p className="mt-1 break-all font-mono text-[11px] text-subtle">withdrawal {x.transactionId} · tx {short(x.hash)}</p>
        {!open ? <Button className="mt-3" size="sm" variant="outline" onClick={() => setOpen(true)}>Resolve</Button> : (
          <div className="mt-3 space-y-2 rounded-xl bg-surface p-3">
            <div className="grid gap-2 sm:grid-cols-[14rem_1fr]">
              <select value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-lg border border-input bg-background px-2 py-1.5 text-sm">{REASONS.map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>)}</select>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (required, 10+ characters)" className="rounded-lg border border-input bg-background px-3 py-1.5 text-sm" />
            </div>
            <input value={refundTxHash} onChange={(e) => setHash(e.target.value.trim())} placeholder="Stellar tx hash of the refund (64 hex; required to mark refunded)" className="block w-full rounded-lg border border-input bg-background px-3 py-1.5 font-mono text-xs" />
            {err && <p className="text-sm text-[var(--color-danger)]">{err}</p>}
            <div className="flex gap-2">
              <Button size="sm" variant="brand" disabled={note.trim().length < 10 || !/^[0-9a-f]{64}$/i.test(refundTxHash) || run.isPending} onClick={() => run.mutate('refunded')}>Mark refunded</Button>
              <Button size="sm" variant="outline" disabled={note.trim().length < 10 || run.isPending} onClick={() => run.mutate('retained')}>Retain</Button>
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function ReviewsPage() {
  const qc = useQueryClient();
  const reviews = useQuery({ queryKey: ['wd-reviews'], queryFn: () => bizGet<{ reviews: Review[] }>('/admin/withdrawal-reviews'), refetchInterval: 20000 });
  const excess = useQuery({ queryKey: ['wd-excess'], queryFn: () => bizGet<{ excess: Excess[]; unmatched: Unmatched[] }>('/admin/withdrawal-excess'), refetchInterval: 20000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['wd-reviews'] }); qc.invalidateQueries({ queryKey: ['wd-excess'] }); };
  const loading = reviews.isLoading || excess.isLoading;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-ink"><Scale className="h-6 w-6" /> Withdrawal reviews</h1>
        <p className="text-sm text-subtle">Payments that were not paid automatically. The customer&apos;s agreed rate is never changed by the system: you decide, with a reason, and it is audit-logged.</p>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-ink">Payments awaiting a decision {reviews.data ? `(${reviews.data.reviews.length})` : ''}</h2>
        {loading ? <Skeleton className="h-20 w-full" /> : !reviews.data?.reviews.length ? <Card><CardContent className="py-8 text-center text-sm text-subtle">Nothing to review.</CardContent></Card> : reviews.data.reviews.map((r) => <ReviewCard key={r.operationId} r={r} refresh={refresh} />)}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-ink">Excess funds &amp; duplicates {excess.data ? `(${excess.data.excess.length})` : ''}</h2>
        {loading ? <Skeleton className="h-20 w-full" /> : !excess.data?.excess.length ? <Card><CardContent className="py-8 text-center text-sm text-subtle">No excess funds to resolve.</CardContent></Card> : excess.data.excess.map((x) => <ExcessCard key={x.id} x={x} refresh={refresh} />)}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-ink">Unmatched inbound payments {excess.data ? `(${excess.data.unmatched.length})` : ''}</h2>
        <p className="text-xs text-subtle">USDC received by the treasury with no memo, or a memo no withdrawal quote claims. Never dropped: visible here until something claims it.</p>
        {excess.data?.unmatched.length ? (
          <div className="divide-y divide-line rounded-xl border border-line bg-white text-sm">
            {excess.data.unmatched.map((u) => (
              <div key={u.operationId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="font-medium text-ink">{u.amountUsdc} USDC</span>
                <span className="text-subtle">memo {u.memo ?? '(none)'}</span>
                <span className="font-mono text-[11px] text-subtle">{short(u.hash)}</span>
                <span className="text-xs text-subtle">{dateTime(u.paidAt)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}
