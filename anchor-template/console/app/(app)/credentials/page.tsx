'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useAnchor } from '@/components/anchor-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { ConfirmButton, errorText, Field, Input, LoadError, Mono, Notice, PageHeader, Section } from '@/components/ui/kit';

// Operator credential management. Values are write-only: we render the MASKED shape
// (which keys are set, when) from the R2a API and never fetch/display a secret. Adding
// or rotating writes straight to the SecretStore; the DB only stores a reference.
interface MaskedCredential {
  provider: string;
  configured: boolean;
  keyNames: string[];
  secretProvider: string | null;
  lastRotatedAt: string | null;
  updatedAt: string | null;
}

// Provider field specs (match the SecretStore's known keys). `optional` fields may be left blank. Every value is a
// secret input: never prefilled, never echoed back.
interface Spec { label: string; use: string; blurb: string; fields: { key: string; label: string; optional?: boolean }[] }
const PROVIDERS: Record<string, Spec> = {
  razorpay: {
    label: 'Razorpay', use: 'Collects rupees', blurb: 'Takes the customer\u2019s payment when they buy, and confirms it by webhook. Needed before launch.',
    fields: [{ key: 'RAZORPAY_KEY_ID', label: 'Key ID' }, { key: 'RAZORPAY_KEY_SECRET', label: 'Key secret' }, { key: 'RAZORPAY_WEBHOOK_SECRET', label: 'Webhook secret', optional: true }],
  },
  cashfree: {
    label: 'Cashfree', use: 'Pays out rupees', blurb: 'Sends rupees to the customer\u2019s bank by IMPS, NEFT or UPI when they sell.',
    fields: [{ key: 'CASHFREE_APP_ID', label: 'App ID' }, { key: 'CASHFREE_SECRET_KEY', label: 'Secret key' }, { key: 'CASHFREE_WEBHOOK_SECRET', label: 'Webhook secret', optional: true }],
  },
  treasury: {
    label: 'Treasury account', use: 'Signs on Stellar', blurb: 'The secret seed that sends your asset to buyers and receives it back from sellers.',
    fields: [{ key: 'TREASURY_SECRET', label: 'Secret seed' }],
  },
};

export default function CredentialsPage() {
  const { orgId, anchorId } = useAnchor();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const base = `/organizations/${orgId}/anchors/${anchorId}/credentials`;
  const { data, error, refetch } = useQuery({ queryKey: ['credentials', anchorId], queryFn: () => api.get<MaskedCredential[]>(base), enabled: !!orgId && !!anchorId });
  const refresh = () => qc.invalidateQueries({ queryKey: ['credentials', anchorId] });
  const remove = useMutation({ mutationFn: (provider: string) => api.del(`${base}/${provider}`), onSuccess: refresh });

  return (
    <>
      <PageHeader title="Provider keys" desc="The accounts your anchor uses to collect, pay out and sign. Once saved, a key can be replaced or removed, but nobody can read it back, including NordStern." />
      {remove.isError && <Notice tone="danger" className="mb-5">{errorText(remove.error, 'The keys were not removed.')}</Notice>}
      <div className="space-y-12">
        <Section flush>
          {!data ? (error ? <LoadError what="your provider keys" retry={refetch} /> : <RowsSkeleton rows={3} />) : (
            <div className="divide-y divide-line">{Object.entries(PROVIDERS).map(([provider, spec]) => {
              const cred = data.find((c) => c.provider === provider);
              const set = cred?.configured ?? false;
              return (
                <article key={provider} className="py-5">
                  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                    <div className="min-w-0 flex-1 basis-72">
                      <div className="flex flex-wrap items-center gap-2.5"><h2 className="text-base font-semibold tracking-[-0.01em]">{spec.label}</h2><Badge tone={set ? 'success' : 'neutral'}>{set ? 'Saved' : 'Not set'}</Badge></div>
                      <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-subtle"><span className="font-medium text-ink">{spec.use}.</span> {spec.blurb}</p>
                      {set && cred && <p className="mt-2 text-[13px] leading-relaxed text-subtle">{cred.keyNames.map((k, i) => <span key={k}>{i > 0 && ', '}<Mono className="break-all">{k}</Mono></span>)}{cred.lastRotatedAt && <span className="block">Last changed {dateTime(cred.lastRotatedAt)}</span>}</p>}
                    </div>
                    <div className="flex gap-2">
                      {set && <ConfirmButton variant="ghost" size="sm" confirmVariant="destructive" busy={remove.isPending && remove.variables === provider} title={`Remove the ${spec.label} keys?`} confirm="Remove keys" onConfirm={() => remove.mutate(provider)} body="They are deleted from the secret store. Anything that depends on them stops working until you add new keys.">Remove</ConfirmButton>}
                      <Button variant={set ? 'outline' : 'default'} size="sm" aria-expanded={editing === provider} onClick={() => setEditing(editing === provider ? null : provider)}>{editing === provider ? 'Close' : set ? 'Replace' : 'Add keys'}</Button>
                    </div>
                  </div>
                  {editing === provider && <CredentialForm base={base} provider={provider} spec={spec} rotate={set} onDone={() => { setEditing(null); refresh(); }} />}
                </article>);
            })}</div>)}
        </Section>

        <Section title="How keys are protected">
          <ul className="max-w-[75ch] list-disc space-y-2 pl-5 text-sm leading-relaxed text-subtle marker:text-line-strong">
            <li>They are kept in a secret store, separate for each anchor, and never in a database, the code or an image.</li>
            <li>No API returns them. This page only learns which keys exist and when they changed.</li>
            <li>Your anchor receives them when it starts.</li>
            <li>The treasury seed is encrypted a second time and decrypted only to sign.</li>
          </ul>
        </Section>
      </div>
    </>
  );
}

function CredentialForm({ base, provider, spec, rotate, onDone }: { base: string; provider: string; spec: Spec; rotate: boolean; onDone: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (credentials: Record<string, string>) => (rotate ? api.post(`${base}/${provider}/rotate`, { credentials }) : api.put(`${base}/${provider}`, { credentials })),
    onSuccess: onDone,
  });
  return (
    <form className="mt-5 space-y-4 rounded-md bg-surface p-4 sm:p-5" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v))); }}>
      <div className="grid gap-4 sm:grid-cols-2">{spec.fields.map((f) => (
        <Field key={f.key} label={f.optional ? `${f.label} (optional)` : f.label}><Input type="password" autoComplete="off" required={!f.optional} pattern=".*\S.*" className="font-mono" value={values[f.key] ?? ''} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))} /></Field>
      ))}</div>
      {save.isError && <Notice tone="danger">{errorText(save.error, 'The keys were not saved.')}</Notice>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><Button type="submit" busy={save.isPending}>{rotate ? 'Replace keys' : 'Save keys'}</Button>{rotate && <p className="text-sm text-subtle">The current keys are overwritten.</p>}</div>
    </form>
  );
}
