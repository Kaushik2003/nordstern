'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Plus } from 'lucide-react';
import { bizGet, bizPost, bizDelete } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { ConfirmButton, Dialog, DialogActions, Empty, errorText, Field, Input, LoadError, Mono, Notice, PageHeader, Section } from '@/components/ui/kit';

interface Key { id: string; name: string; masked: string; scopes: string[]; live: boolean; created: number; lastUsed: number | null }

export default function ApiKeysPage() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['keys'] });
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['keys'], queryFn: () => bizGet<{ keys: Key[] }>('/admin/developer/keys') });
  const [secret, setSecret] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const del = useMutation({ mutationFn: (id: string) => bizDelete(`/admin/developer/keys/${id}`), onSuccess: refresh });
  const roll = useMutation({ mutationFn: (id: string) => bizPost<{ secret: string }>(`/admin/developer/keys/${id}/roll`), onSuccess: (r) => { setSecret(r.secret); refresh(); } });

  return (
    <>
      <PageHeader title="API keys" desc="Keys for your own software. The anchor does not accept them on any endpoint yet, so create one only to prepare an integration.">
        <Button onClick={() => setCreating(true)}><Plus className="size-4" />Create key</Button>
      </PageHeader>
      {(del.error ?? roll.error) && <Notice tone="danger" className="mb-5">{errorText(del.error ?? roll.error, 'That did not go through. The key was not changed.')}</Notice>}
      <Section flush>
        {isLoading ? <RowsSkeleton rows={3} /> : error && !data ? <LoadError what="your keys" retry={refetch} /> : !data?.keys.length ? <Empty title="No keys yet">Create one and store it somewhere safe. It is shown once.</Empty> : (
          <Table><THead><TR><TH>Name</TH><TH>Key</TH><TH>Type</TH><TH>Created</TH><TH>Last replaced</TH><TH><span className="sr-only">Actions</span></TH></TR></THead>
            <TBody>{data.keys.map((k) => (
              <TR key={k.id}><TD className="font-medium">{k.name}</TD><TD><Mono className="text-subtle">{k.masked.replace(/•+/, '…')}</Mono></TD><TD><Badge tone={k.live ? 'warning' : 'neutral'}>{k.live ? 'Live' : 'Test'}</Badge></TD>
                <TD className="text-subtle">{dateTime(new Date(k.created).toISOString())}</TD><TD className="text-subtle">{k.lastUsed ? dateTime(new Date(k.lastUsed).toISOString()) : 'Never'}</TD>
                <TD><div className="flex justify-end gap-1">
                  <ConfirmButton variant="ghost" size="sm" busy={roll.isPending && roll.variables === k.id} title={`Replace ${k.name}?`} confirm="Replace key" onConfirm={() => roll.mutate(k.id)} body="You get a new key, and the old one stops working straight away.">Replace</ConfirmButton>
                  <ConfirmButton variant="ghost" size="sm" confirmVariant="destructive" busy={del.isPending && del.variables === k.id} title={`Delete ${k.name}?`} confirm="Delete key" onConfirm={() => del.mutate(k.id)} body="Anything using this key stops working. This cannot be undone.">Delete</ConfirmButton>
                </div></TD></TR>))}</TBody></Table>)}
      </Section>
      {creating && <CreateDialog onClose={() => setCreating(false)} onCreated={(s) => { setCreating(false); setSecret(s); refresh(); }} />}
      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </>
  );
}

function CreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (secret: string) => void }) {
  const [name, setName] = useState('');
  const [live, setLive] = useState(false);
  const create = useMutation({ mutationFn: () => bizPost<{ secret: string }>('/admin/developer/keys', { name, live }), onSuccess: (r) => onCreated(r.secret) });
  return (
    <Dialog title="Create an API key" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-4">
        <Field label="Name" hint="Say what will use it, so you know what breaks if you delete it."><Input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Accounting export" /></Field>
        <label className="flex gap-3 text-sm"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} className="mt-0.5 size-4 shrink-0" /><span><span className="font-medium">Live key</span><span className="block text-subtle">Meant for real money. Leave this off while you test.</span></span></label>
        {create.isError && <Notice tone="danger">{errorText(create.error, 'The key was not created.')}</Notice>}
        <DialogActions><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!name.trim()} busy={create.isPending}>Create key</Button></DialogActions>
      </form>
    </Dialog>
  );
}

function SecretDialog({ secret, onClose }: { secret: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog title="Copy your key now" onClose={onClose}>
      <p className="text-[15px] leading-relaxed text-subtle">This is the only time it is shown. If you lose it, replace the key.</p>
      <div className="mt-4 flex items-center gap-3 rounded-md bg-surface p-3.5">
        <code className="min-w-0 flex-1 break-all text-[13px]">{secret}</code>
        <Button variant="outline" size="sm" onClick={() => navigator.clipboard?.writeText(secret).then(() => setCopied(true))}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? 'Copied' : 'Copy'}</Button>
      </div>
      <DialogActions><Button onClick={onClose}>I have saved it</Button></DialogActions>
    </Dialog>
  );
}
