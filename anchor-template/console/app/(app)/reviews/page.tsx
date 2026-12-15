'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { bizGet, bizPost } from '@/lib/api';
import { dateTime, exact, inr, words } from '@/lib/format';
import { ExplorerLink } from '@/components/explorer-link';
import { DecisionCard } from '@/components/decision-card';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TNum, TR } from '@/components/ui/table';
import { Empty, errorText, Field, Input, LoadError, Mono, NOTE_MIN, NoteField, Notice, PageHeader, Section, Select } from '@/components/ui/kit';

// Withdrawal payments the system will NOT pay automatically. Deciding needs an owner/admin, a coded reason and a written
// note; every decision is audit-logged server-side. Excess/duplicate funds are a SEPARATE ledger: they are never part of
// the agreed payout.

interface Review { operationId: string; hash: string; transactionId: string; classification: string; receivedUsdc: string; paidAt: string; quotedUsdc: string | null; quotedInr: string | null; quoteExpiresAt: string | null }
interface Excess { id: string; operationId: string; hash: string; transactionId: string; kind: 'overpaid' | 'duplicate'; excessUsdc: string; receivedUsdc: string; paidAt: string }
interface Unmatched { operationId: string; hash: string; memo: string | null; amountUsdc: string; paidAt: string }

const CASES: Record<string, { label: string; tone: BadgeTone; why: string }> = {
  late: { label: 'Arrived late', tone: 'warning', why: 'The payment reached the ledger after the quote expired. Approving pays the locked amount unless you enter another one.' },
  partial: { label: 'Too little', tone: 'danger', why: 'Less USDC arrived than was quoted, so no rate was agreed for this amount. Enter the rupees to pay.' },
  overpaid: { label: 'Too much', tone: 'warning', why: 'More USDC arrived than was quoted. Approving pays the quoted amount only; the surplus is listed under Excess and duplicates.' },
  before_quote: { label: 'Before the quote', tone: 'danger', why: 'The payment arrived before a rate was locked. Enter the rupees to pay if you approve.' },
  no_quote: { label: 'No quote', tone: 'danger', why: 'The payment is for a sale that never had a locked rate. Enter the rupees to pay if you approve.' },
};
const needsAmount = (c: string) => c === 'partial' || c === 'before_quote' || c === 'no_quote';
const REASONS = ['customer_contacted', 'amount_verified_on_chain', 'rate_agreed_with_customer', 'late_goodwill', 'funds_not_received', 'duplicate_request', 'operator_correction', 'other'];
const short = (s: string) => `${s.slice(0, 8)}…${s.slice(-6)}`;
const ReasonField = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <Field label="Reason"><Select value={value} onChange={(e) => onChange(e.target.value)}>{REASONS.map((x) => <option key={x} value={x}>{words(x)}</option>)}</Select></Field>
);

function ReviewCard({ r, refresh }: { r: Review; refresh: () => void }) {
  const [reason, setReason] = useState('amount_verified_on_chain');
  const [note, setNote] = useState('');
  const [inrAmount, setInr] = useState('');
  const run = useMutation({
    mutationFn: (action: 'approve' | 'reject') => bizPost(`/admin/withdrawal-reviews/${encodeURIComponent(r.operationId)}/resolve`, { action, reason, note, ...(inrAmount ? { inrAmount } : {}) }),
    onSuccess: refresh,
  });
  const c = CASES[r.classification] ?? { label: words(r.classification), tone: 'danger' as const, why: '' };
  const required = needsAmount(r.classification);
  const noted = note.trim().length >= NOTE_MIN;

  return (
    <DecisionCard badge={<Badge tone={c.tone}>{c.label}</Badge>} title={`${exact(r.receivedUsdc)} USDC received`} why={c.why} action="Review"
      facts={[
        ['Quoted', r.quotedUsdc ? `${exact(r.quotedUsdc)} USDC for ${inr(r.quotedInr)}` : 'No quote'], ['On the ledger', dateTime(r.paidAt)],
        ['Quote expired', r.quoteExpiresAt ? dateTime(r.quoteExpiresAt) : '—'], ['Stellar transaction', <ExplorerLink key="h" kind="tx" value={r.hash}><Mono>{short(r.hash)}</Mono></ExplorerLink>],
        ['Sale', <Mono key="t">{r.transactionId}</Mono>], ['Operation', <Mono key="o">{r.operationId}</Mono>],
      ]}>
      <div className="grid gap-4 sm:grid-cols-2">
        <ReasonField value={reason} onChange={setReason} />
        {(required || r.classification === 'late') && (
          <Field label={required ? 'Rupees to pay' : 'Rupees to pay (optional)'} hint={required ? 'Required: there is no agreed rate.' : 'Leave empty to pay the locked amount.'} unit="INR"><Input value={inrAmount} onChange={(e) => setInr(e.target.value)} inputMode="decimal" placeholder="927.20" /></Field>
        )}
      </div>
      <NoteField value={note} onChange={setNote} label="Why are you making this decision?" placeholder="Spoke to the customer, amount confirmed" />
      {run.isError && <Notice tone="danger">{errorText(run.error, 'The decision was not recorded.')}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!noted || (required && !inrAmount) || run.isPending} busy={run.isPending && run.variables === 'approve'} onClick={() => run.mutate('approve')}>Approve payout</Button>
        <Button variant="outline" disabled={!noted || run.isPending} busy={run.isPending && run.variables === 'reject'} onClick={() => run.mutate('reject')}>Reject, do not pay</Button>
      </div>
    </DecisionCard>
  );
}

function ExcessCard({ x, refresh }: { x: Excess; refresh: () => void }) {
  const [reason, setReason] = useState('operator_correction');
  const [note, setNote] = useState('');
  const [refundTxHash, setHash] = useState('');
  const run = useMutation({
    mutationFn: (disposition: 'refunded' | 'retained') => bizPost(`/admin/withdrawal-excess/${x.id}/resolve`, { disposition, reason, note, ...(disposition === 'refunded' ? { refundTxHash } : {}) }),
    onSuccess: refresh,
  });
  const noted = note.trim().length >= NOTE_MIN;
  const hashOk = /^[0-9a-f]{64}$/i.test(refundTxHash);

  return (
    <DecisionCard badge={<Badge tone={x.kind === 'duplicate' ? 'info' : 'warning'}>{words(x.kind)}</Badge>} title={`${exact(x.excessUsdc)} USDC to return or keep`} action="Resolve"
      why={x.kind === 'duplicate' ? 'A second payment for a sale that was already funded. It is never paid out.' : `The part above the quoted amount. ${exact(x.receivedUsdc)} USDC was received in total.`}
      facts={[['On the ledger', dateTime(x.paidAt)], ['Stellar transaction', <ExplorerLink key="h" kind="tx" value={x.hash}><Mono>{short(x.hash)}</Mono></ExplorerLink>], ['Sale', <Mono key="t">{x.transactionId}</Mono>]]}>
      <div className="grid gap-4 sm:grid-cols-2">
        <ReasonField value={reason} onChange={setReason} />
        <Field label="Refund transaction hash" hint={refundTxHash && !hashOk ? 'A Stellar hash is 64 characters, 0 to 9 and a to f.' : 'Needed only to mark this as refunded.'}><Input value={refundTxHash} aria-invalid={!!refundTxHash && !hashOk} onChange={(e) => setHash(e.target.value.trim())} className="font-mono" /></Field>
      </div>
      <NoteField value={note} onChange={setNote} label="Why are you making this decision?" />
      {run.isError && <Notice tone="danger">{errorText(run.error, 'The decision was not recorded.')}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!noted || !hashOk || run.isPending} busy={run.isPending && run.variables === 'refunded'} onClick={() => run.mutate('refunded')}>Mark as refunded</Button>
        <Button variant="outline" disabled={!noted || run.isPending} busy={run.isPending && run.variables === 'retained'} onClick={() => run.mutate('retained')}>Keep the funds</Button>
      </div>
    </DecisionCard>
  );
}

export default function ReviewsPage() {
  const qc = useQueryClient();
  const reviews = useQuery({ queryKey: ['wd-reviews'], queryFn: () => bizGet<{ reviews: Review[] }>('/admin/withdrawal-reviews'), refetchInterval: 20000 });
  const excess = useQuery({ queryKey: ['wd-excess'], queryFn: () => bizGet<{ excess: Excess[]; unmatched: Unmatched[] }>('/admin/withdrawal-excess'), refetchInterval: 20000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['wd-reviews'] }); qc.invalidateQueries({ queryKey: ['wd-excess'] }); };
  const count = (n?: number) => (n ? ` (${n})` : '');

  return (
    <>
      <PageHeader title="Withdrawal reviews" desc="USDC that arrived but did not match its quote, so nothing was paid automatically. You decide, with a reason. The customer's agreed rate is never changed for you." />
      <div className="space-y-12">
        <Section title={`Waiting for a decision${count(reviews.data?.reviews.length)}`} flush>
          {reviews.isLoading ? <RowsSkeleton rows={2} /> : !reviews.data ? <LoadError what="the reviews" retry={reviews.refetch} />
            : !reviews.data.reviews.length ? <Empty title="Nothing to review">Payments that match their quote are paid without you.</Empty> : reviews.data.reviews.map((r) => <ReviewCard key={r.operationId} r={r} refresh={refresh} />)}
        </Section>
        <Section title={`Excess and duplicates${count(excess.data?.excess.length)}`} flush>
          {excess.isLoading ? <RowsSkeleton rows={2} /> : !excess.data ? <LoadError what="excess funds" retry={excess.refetch} />
            : !excess.data.excess.length ? <Empty title="No excess funds" /> : excess.data.excess.map((x) => <ExcessCard key={x.id} x={x} refresh={refresh} />)}
        </Section>
        <Section title={`Unmatched payments${count(excess.data?.unmatched.length)}`} desc="USDC that reached the treasury with no memo, or with a memo no sale is waiting for. It stays listed until something claims it." flush>
          {excess.isLoading ? <RowsSkeleton rows={2} /> : !excess.data?.unmatched.length ? <Empty title="Every payment is matched" /> : (
            <Table><THead><TR><TH>Memo</TH><TH>Stellar transaction</TH><TH>Received</TH><TH className="text-right">Amount</TH></TR></THead>
              <TBody>{excess.data.unmatched.map((u) => <TR key={u.operationId}><TD>{u.memo ? <Mono>{u.memo}</Mono> : 'No memo'}</TD><TD><ExplorerLink kind="tx" value={u.hash}><Mono>{short(u.hash)}</Mono></ExplorerLink></TD><TD className="text-subtle">{dateTime(u.paidAt)}</TD><TNum className="font-medium">{exact(u.amountUsdc)} USDC</TNum></TR>)}</TBody></Table>)}
        </Section>
      </div>
    </>
  );
}
