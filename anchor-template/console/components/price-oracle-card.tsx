'use client';

import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Radar, Save } from 'lucide-react';
import { bizGet, bizPost, ApiError } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { dateTime } from '@/lib/format';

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

const statusTone = (s: string | null | undefined): BadgeTone => (s === 'ok' ? 'success' : s === 'warn' ? 'warning' : s === 'block' ? 'danger' : 'neutral');
const THRESHOLDS: { key: keyof Policy; label: string; unit: string }[] = [
  { key: 'warnBps', label: 'Warn when rate differs by', unit: 'bps' }, { key: 'blockBps', label: 'Block new orders at', unit: 'bps' },
  { key: 'depegWarnBps', label: 'USDC depeg warn', unit: 'bps' }, { key: 'depegBlockBps', label: 'USDC depeg block', unit: 'bps' },
  { key: 'jumpWarnBps', label: 'One-tick jump warn', unit: 'bps' }, { key: 'staleSec', label: 'Ignore reference older than', unit: 'sec' },
];

export function PriceOracleCard() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['price-oracle'], queryFn: () => bizGet<Oracle>('/admin/price-oracle'), refetchInterval: 30000 });
  const audit = useQuery({ queryKey: ['price-audit'], queryFn: () => bizGet<{ rows: AuditRow[] }>('/admin/price-audit?limit=8') });
  const [draft, setDraft] = useState<Policy | null>(null);
  const [reason, setReason] = useState('calibration');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  useEffect(() => { if (data && !draft) setDraft(data.policy); }, [data, draft]);

  const save = useMutation({
    mutationFn: (p: { mode: Policy['mode']; thresholds: Partial<Policy> }) => bizPost('/admin/price-oracle/config', { mode: p.mode, thresholds: p.thresholds, reason, note }),
    onSuccess: () => { setMsg({ tone: 'success', text: 'Saved. Takes effect immediately and is recorded in the audit log.' }); setNote(''); setDraft(null); qc.invalidateQueries({ queryKey: ['price-oracle'] }); },
    onError: (e) => setMsg({ tone: 'danger', text: e instanceof ApiError ? e.message : 'Save failed' }),
  });

  if (isLoading || !data || !draft) {
    return <Card><CardContent className="p-5">{error ? <p className="text-sm text-[var(--color-danger)]">Could not load the price oracle.</p> : <Skeleton className="h-40 w-full" />}</CardContent></Card>;
  }

  const { primary, reference, verdict } = data;
  const changed = JSON.stringify(draft) !== JSON.stringify(data.policy);
  const { mode, ...thresholds } = draft;
  const cross = reference && reference.referenceNetwork !== reference.anchorNetwork;

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-base"><Radar className="h-4 w-4" /> Price oracle (Reflector)</CardTitle>
          <div className="flex items-center gap-2">
            {verdict && <Badge tone={statusTone(verdict.status)}>{verdict.status}</Badge>}
            <Badge tone={data.policy.mode === 'enforce' ? 'warning' : 'neutral'}>{data.policy.mode}</Badge>
          </div>
        </div>
        <CardDescription>{data.note} The guard can only refuse to <em>start</em> a new order (in enforce mode, on a fresh reference); it never touches an order already in progress.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!data.applicable && <p className="rounded-lg bg-surface px-3 py-2 text-sm text-subtle">This anchor&apos;s asset has no market reference (fixed-price or non-USDC asset), so the guard is not applicable.</p>}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-line p-3">
            <p className="text-xs text-subtle">This anchor&apos;s rate (used for pricing)</p>
            <p className="text-lg font-semibold text-ink">{primary ? `₹${primary.inrPerUsdc}` : '—'}</p>
            <p className="text-xs text-subtle">{primary ? `${primary.source}${primary.stale ? ' · stale' : ''}` : data.primaryError ?? 'unavailable'}</p>
          </div>
          <div className="rounded-xl border border-line p-3">
            <p className="text-xs text-subtle">Reference (context only){cross ? ` · ${reference!.referenceNetwork} data` : ''}</p>
            <p className="text-lg font-semibold text-ink">{reference ? `₹${reference.inrPerUsdc}` : '—'}</p>
            <p className="text-xs text-subtle">{reference ? `${reference.ageSeconds}s old · as of ${dateTime(reference.asOf)}` : `unavailable (${data.referenceUnavailable ?? 'unknown'})`}</p>
          </div>
          <div className="rounded-xl border border-line p-3">
            <p className="text-xs text-subtle">Difference</p>
            <p className="text-lg font-semibold text-ink">{verdict?.deviationBps != null ? `${verdict.deviationBps} bps` : '—'}</p>
            <p className="text-xs text-subtle">{verdict?.depegBps != null ? `USDC peg offset ${verdict.depegBps} bps` : 'no verdict (reference unavailable or stale)'}</p>
          </div>
        </div>
        {verdict?.reasons.length ? <ul className="space-y-1 text-sm text-subtle">{verdict.reasons.map((r) => <li key={r.code}>• {r.message}</li>)}</ul> : null}

        <div>
          <p className="mb-1.5 text-sm font-medium text-ink">Last {data.summary.hours}h of locked rates</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-subtle">{data.summary.total} orders/quotes</span>
            {Object.entries(data.summary.byStatus).map(([k, v]) => <Badge key={k} tone={statusTone(k)}>{k}: {v}</Badge>)}
            {data.summary.maxDeviationBps != null && <span className="text-subtle">· max difference {data.summary.maxDeviationBps} bps</span>}
          </div>
          {audit.data?.rows.length ? (
            <div className="mt-2 divide-y divide-line rounded-xl border border-line text-xs">
              {audit.data.rows.map((r) => (
                <div key={`${r.kind}:${r.transactionId}`} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <span className="text-subtle">{dateTime(r.at)} · {r.kind}</span>
                  <span className="text-ink">₹{r.inrPerUsdc}{r.referenceInrPerUsdc ? ` vs ₹${r.referenceInrPerUsdc}` : ''}</span>
                  <span className="flex items-center gap-1.5">{r.deviationBps != null && <span className="text-subtle">{r.deviationBps} bps</span>}<Badge tone={statusTone(r.guardStatus)}>{r.guardStatus ?? 'none'}</Badge></span>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <div className="space-y-3 border-t border-line pt-4">
          <p className="text-sm font-medium text-ink">Configuration <span className="font-normal text-subtle">(owner/admin; audited)</span></p>
          <label className="block text-sm">
            <span className="text-subtle">Mode</span>
            <select value={mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as Policy['mode'] })} className="mt-1 block w-full rounded-lg border border-input bg-background px-3 py-2 text-sm sm:w-72">
              <option value="off">off: do not consult the oracle</option>
              <option value="advisory">advisory: record and warn only (default)</option>
              <option value="enforce">enforce: refuse to start a new order on a fresh, strong disagreement</option>
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            {THRESHOLDS.map((t) => {
              const [lo, hi] = data.bounds[t.key as string] ?? [0, 0];
              return (
                <label key={t.key} className="block text-sm">
                  <span className="text-subtle">{t.label}</span>
                  <div className="mt-1 flex items-center rounded-lg border border-input bg-background px-3 focus-within:ring-2 focus-within:ring-ring">
                    <input type="number" min={lo} max={hi} value={Number(thresholds[t.key as keyof typeof thresholds])} onChange={(e) => setDraft({ ...draft, [t.key]: Number(e.target.value) })} className="w-full bg-transparent py-2 text-sm text-ink outline-none" />
                    <span className="text-xs text-subtle">{t.unit}</span>
                  </div>
                  <span className="text-[11px] text-subtle">{lo}–{hi} · default {Number(data.defaults[t.key])}</span>
                </label>
              );
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
            <label className="block text-sm"><span className="text-subtle">Reason</span>
              <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 block w-full rounded-lg border border-input bg-background px-3 py-2 text-sm">
                {data.reasons.map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>)}
              </select>
            </label>
            <label className="block text-sm"><span className="text-subtle">Note (required, 10+ characters)</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why this change is being made" className="mt-1 block w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
            </label>
          </div>
          {msg && <p className={`rounded-lg px-3 py-2 text-sm ${msg.tone === 'success' ? 'bg-[var(--color-success-bg)] text-[var(--color-success)]' : 'bg-[var(--color-danger-bg)] text-[var(--color-danger)]'}`}>{msg.text}</p>}
          <div className="flex items-center gap-2">
            <Button variant="brand" size="sm" disabled={!changed || note.trim().length < 10 || save.isPending} onClick={() => save.mutate({ mode, thresholds: thresholds as Partial<Policy> })}>
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save configuration
            </Button>
            {changed && <Button variant="ghost" size="sm" onClick={() => { setDraft(data.policy); setMsg(null); }}>Reset</Button>}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
