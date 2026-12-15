'use client';

import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { bizGet, bizPost } from '@/lib/api';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TNum, TR } from '@/components/ui/table';
import { errorText, Field, Input, LoadError, NOTE_MIN, NoteField, Notice, Section, Select } from '@/components/ui/kit';
import { dateTime, kindLabel, words } from '@/lib/format';

// Price oracle (Reflector): READ-ONLY reference data + the guard's judgement of THIS anchor's own rate.
// The reference never sets or replaces a price. Changing mode/thresholds needs an owner or admin, a reason and a note;
// every change is audit-logged server-side and takes effect immediately.

interface Policy { mode: 'off' | 'advisory' | 'enforce'; warnBps: number; blockBps: number; staleSec: number; depegWarnBps: number; depegBlockBps: number; jumpWarnBps: number }
interface Oracle {
  applicable: boolean; anchorNetwork: 'mainnet' | 'testnet'; policy: Policy; defaults: Policy; bounds: Record<string, [number, number]>; reasons: string[];
  primary: { inrPerUsdc: string; source: string; stale: boolean } | null; primaryError: string | null;
  reference: { inrPerUsdc: string; usdcUsd: string; asOf: string; ageSeconds: number; referenceNetwork: string; anchorNetwork: string; note: string } | null; referenceUnavailable: string | null;
  verdict: { status: string; mode: string; blocked: boolean; deviationBps: number | null; depegBps: number | null; reasons: { code: string; message: string }[] } | null;
  summary: { hours: number; total: number; byStatus: Record<string, number>; maxDeviationBps: number | null };
  note: string;
}
interface AuditRow { kind: string; transactionId: string; at: string; inrPerUsdc: string; referenceInrPerUsdc: string | null; deviationBps: number | null; guardStatus: string | null }

const VERDICT: Record<string, { label: string; tone: BadgeTone }> = { ok: { label: 'Within range', tone: 'success' }, warn: { label: 'Differs', tone: 'warning' }, block: { label: 'Far off', tone: 'danger' } };
const verdictOf = (s: string | null | undefined) => (s ? VERDICT[s] ?? { label: words(s), tone: 'neutral' as const } : { label: 'Not checked', tone: 'neutral' as const });
const MODES: { key: Policy['mode']; label: string; hint: string }[] = [
  { key: 'off', label: 'Off', hint: 'Do not compare rates.' },
  { key: 'advisory', label: 'Record and warn', hint: 'Log every difference. Never stop an order.' },
  { key: 'enforce', label: 'Refuse new orders', hint: 'When a fresh reference disagrees strongly, do not start the order.' },
];
const THRESHOLDS: { key: keyof Policy; label: string; unit: string }[] = [
  { key: 'warnBps', label: 'Warn when rates differ by', unit: 'bps' }, { key: 'blockBps', label: 'Refuse orders at', unit: 'bps' }, { key: 'jumpWarnBps', label: 'Warn on a sudden jump of', unit: 'bps' },
  { key: 'depegWarnBps', label: 'Warn when USDC is off $1 by', unit: 'bps' }, { key: 'depegBlockBps', label: 'Refuse when USDC is off by', unit: 'bps' }, { key: 'staleSec', label: 'Ignore a reference older than', unit: 'sec' },
];

export function PriceOracleCard() {
  const qc = useQueryClient();
  const { data, error, refetch } = useQuery({ queryKey: ['price-oracle'], queryFn: () => bizGet<Oracle>('/admin/price-oracle'), refetchInterval: 30000 });
  const audit = useQuery({ queryKey: ['price-audit'], queryFn: () => bizGet<{ rows: AuditRow[] }>('/admin/price-audit?limit=8') });
  const [draft, setDraft] = useState<Policy | null>(null);
  const [reason, setReason] = useState('calibration');
  const [note, setNote] = useState('');
  useEffect(() => { if (data && !draft) setDraft(data.policy); }, [data, draft]);

  const save = useMutation({
    mutationFn: (p: { mode: Policy['mode']; thresholds: Partial<Policy> }) => bizPost('/admin/price-oracle/config', { mode: p.mode, thresholds: p.thresholds, reason, note }),
    onSuccess: () => { setNote(''); setDraft(null); qc.invalidateQueries({ queryKey: ['price-oracle'] }); },
  });

  if (!data || !draft) return <Section title="Rate check" flush>{error && !data ? <LoadError what="the rate check" retry={refetch} /> : <RowsSkeleton rows={4} />}</Section>;

  const { primary, reference, verdict } = data;
  const changed = JSON.stringify(draft) !== JSON.stringify(data.policy);
  const { mode, ...thresholds } = draft;
  const noted = note.trim().length >= NOTE_MIN;
  const current = verdictOf(verdict?.status);
  const edit = (p: Partial<Policy>) => { save.reset(); setDraft({ ...draft, ...p }); };

  return (
    <Section title="Rate check" desc="Compares your rupee rate with Reflector, a public price feed on Stellar. It never sets your price, and it never touches an order that has started." action={verdict && <Badge tone={current.tone}>{current.label}</Badge>}>
      {!data.applicable && <Notice className="mb-5">This asset has no market price to compare with, so the check does not apply.</Notice>}
      <dl className="grid gap-5 sm:grid-cols-3">
        <Figure label="Your rate for 1 USDC" value={primary ? `₹${primary.inrPerUsdc}` : '—'} note={primary ? `${primary.source}${primary.stale ? ', out of date' : ''}` : data.primaryError ?? 'Unavailable'} />
        <Figure label="Reflector reference" value={reference ? `₹${reference.inrPerUsdc}` : '—'} note={reference ? `${dateTime(reference.asOf)}${reference.referenceNetwork !== reference.anchorNetwork ? `, ${reference.referenceNetwork} data` : ''}` : `Unavailable: ${words(data.referenceUnavailable ?? 'unknown reason')}`} />
        <Figure label="Difference" value={verdict?.deviationBps != null ? `${verdict.deviationBps} bps` : '—'} note={verdict?.depegBps != null ? `USDC is ${verdict.depegBps} bps off $1` : 'No fresh reference to compare with'} />
      </dl>
      {verdict?.reasons.length ? <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-subtle">{verdict.reasons.map((r) => <li key={r.code}>{r.message}</li>)}</ul> : null}

      <h3 className="mt-8 text-sm font-semibold">Rates locked in the last {data.summary.hours} hours</h3>
      <p className="mt-0.5 text-sm text-subtle">{data.summary.total} orders{Object.entries(data.summary.byStatus).map(([k, v]) => `, ${v} ${k === 'warn' ? 'outside it' : verdictOf(k).label.toLowerCase()}`).join('')}{data.summary.maxDeviationBps != null && `. Largest difference ${data.summary.maxDeviationBps} bps.`}</p>
      {audit.data?.rows.length ? (
        <div className="mt-3 border-y border-line"><Table><THead><TR><TH>When</TH><TH>Order</TH><TH className="text-right">Your rate</TH><TH className="text-right">Reference</TH><TH className="text-right">Difference</TH><TH>Result</TH></TR></THead>
          <TBody>{audit.data.rows.map((r) => { const v = verdictOf(r.guardStatus); return <TR key={`${r.kind}:${r.transactionId}`}><TD className="text-subtle">{dateTime(r.at)}</TD><TD>{kindLabel(r.kind)}</TD><TNum>₹{r.inrPerUsdc}</TNum><TNum>{r.referenceInrPerUsdc ? `₹${r.referenceInrPerUsdc}` : '—'}</TNum><TNum>{r.deviationBps != null ? `${r.deviationBps} bps` : '—'}</TNum><TD><Badge tone={v.tone}>{v.label}</Badge></TD></TR>; })}</TBody></Table></div>
      ) : null}

      <form className="mt-8 space-y-6" onSubmit={(e) => { e.preventDefault(); if (changed && noted) save.mutate({ mode, thresholds: thresholds as Partial<Policy> }); }}>
        <fieldset>
          <legend className="text-sm font-semibold">When the rates disagree</legend>
          <div className="mt-3 grid gap-2 lg:grid-cols-3">{MODES.map((m) => (
            <label key={m.key} className={`flex cursor-pointer items-start gap-3 rounded-md border p-3.5 transition-colors ${mode === m.key ? 'border-brand-700 bg-brand-50' : 'border-line-strong hover:bg-surface'}`}>
              <input type="radio" name="oracle-mode" value={m.key} checked={mode === m.key} onChange={() => edit({ mode: m.key })} className="mt-1 shrink-0" />
              <span className="text-sm"><span className="font-semibold">{m.label}</span><span className="mt-0.5 block leading-snug text-subtle">{m.hint}</span></span>
            </label>))}</div>
        </fieldset>
        <fieldset><legend className="mb-3 text-sm font-semibold">Thresholds</legend><div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {THRESHOLDS.map((t) => { const [lo, hi] = data.bounds[t.key as string] ?? [0, 0]; return (
            <Field key={t.key} label={t.label} unit={t.unit} hint={`${lo} to ${hi}. Default ${Number(data.defaults[t.key])}.`}><Input type="number" min={lo} max={hi} value={Number(thresholds[t.key as keyof typeof thresholds])} onChange={(e) => edit({ [t.key]: Number(e.target.value) })} /></Field>); })}
        </div><p className="mt-3 text-[13px] text-subtle">100 bps is 1%.</p></fieldset>
        {changed && <div className="grid gap-5 sm:grid-cols-[14rem_1fr]">
          <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{data.reasons.map((r) => <option key={r} value={r}>{words(r)}</option>)}</Select></Field>
          <NoteField value={note} onChange={setNote} label="Why are you changing this?" />
        </div>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-5">
          <Button type="submit" disabled={!changed || !noted} busy={save.isPending}>Save rate check</Button>
          {changed && <Button variant="ghost" onClick={() => { save.reset(); setDraft(data.policy); setNote(''); }}>Discard</Button>}
          <p role="status" className={`text-sm ${save.isError ? 'text-danger' : save.isSuccess ? 'text-success' : 'text-subtle'}`}>
            {save.isError ? errorText(save.error, 'The change was not saved.') : save.isSuccess ? 'Saved. It applies from the next order.' : !changed ? 'Change a setting to save. Owners and admins only.' : !noted ? 'Add a note of 10 or more characters to save.' : 'Applies from the next order.'}
          </p>
        </div>
      </form>
    </Section>
  );
}

const Figure = ({ label, value, note }: { label: string; value: string; note: string }) => (
  <div><dt className="text-sm text-subtle">{label}</dt><dd><span className="mt-0.5 block text-xl font-semibold tabular-nums tracking-[-0.015em]">{value}</span><span className="mt-0.5 block text-[13px] text-subtle">{note}</span></dd></div>
);
