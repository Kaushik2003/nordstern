'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { type Member } from '@/lib/members';
import { words } from '@/lib/format';
import { useAnchor } from '@/components/anchor-context';
import { Button } from '@/components/ui/button';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { ConfirmButton, Dialog, DialogActions, errorText, Field, Input, LoadError, Notice, PageHeader, Section, Select } from '@/components/ui/kit';

interface Invitation { id: string; email: string; role: string; status: string }
const ROLES = ['owner', 'admin', 'member', 'billing'];
const roleOptions = (current?: string) => (current && !ROLES.includes(current) ? [current, ...ROLES] : ROLES).map((r) => <option key={r} value={r}>{words(r)}</option>);

export default function TeamPage() {
  const { orgId, role: myRole, loading } = useAnchor();
  const qc = useQueryClient();
  const canManage = myRole === 'owner' || myRole === 'admin';
  const [inviting, setInviting] = useState(false);
  const base = `/organizations/${orgId}`;
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => api.get<Member[]>(`${base}/members`), enabled: !!orgId });
  const invites = useQuery({ queryKey: ['invites', orgId], queryFn: () => api.get<Invitation[]>(`${base}/invitations`), enabled: !!orgId });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['members', orgId] }); qc.invalidateQueries({ queryKey: ['invites', orgId] }); };

  const setRole = useMutation({ mutationFn: ({ id, role }: { id: string; role: string }) => api.patch(`${base}/members/${id}`, { role }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`${base}/members/${id}`), onSuccess: refresh });
  const revoke = useMutation({ mutationFn: (id: string) => api.post(`${base}/invitations/${id}/revoke`), onSuccess: refresh });
  const pending = (invites.data ?? []).filter((i) => i.status === 'pending');
  const failed = setRole.error ?? remove.error ?? revoke.error;

  return (
    <>
      <PageHeader title="Team" desc="People who can open this console. Owners and admins can approve money decisions and manage the team.">
        {canManage && <Button onClick={() => setInviting(true)}><UserPlus className="size-4" />Invite someone</Button>}
      </PageHeader>
      {failed && <Notice tone="danger" className="mb-5">{errorText(failed, 'That change was not saved.')}</Notice>}
      <div className="space-y-12">
        <Section title="Members" flush>
          {loading || members.isLoading ? <RowsSkeleton rows={3} /> : members.isError && !members.data ? <LoadError what="the team" retry={members.refetch} /> : (
            <ul className="divide-y divide-line border-t border-line">{(members.data ?? []).map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-0 py-3">
                <div className="min-w-0 flex-1 basis-52 text-sm"><p className="truncate font-medium">{m.fullName ?? m.email}</p>{m.fullName && <p className="truncate text-subtle">{m.email}</p>}</div>
                {canManage ? <>
                  <Select aria-label={`Role of ${m.fullName ?? m.email}`} value={m.role} onChange={(e) => setRole.mutate({ id: m.id, role: e.target.value })} className="h-9 w-32">{roleOptions(m.role)}</Select>
                  <ConfirmButton variant="ghost" size="sm" confirmVariant="destructive" title={`Remove ${m.fullName ?? m.email}?`} confirm="Remove" onConfirm={() => remove.mutate(m.id)} body="They lose access to this console straight away. You can invite them again later.">Remove</ConfirmButton>
                </> : <span className="text-sm text-subtle">{words(m.role)}</span>}
              </li>))}</ul>)}
        </Section>
        {pending.length > 0 && (
          <Section title="Invitations sent" flush>
            <ul className="divide-y divide-line border-t border-line">{pending.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-0 py-3 text-sm"><div className="min-w-0 flex-1"><p className="truncate font-medium">{i.email}</p><p className="text-subtle">Invited as {words(i.role).toLowerCase()}</p></div>
                {canManage && <Button variant="ghost" size="sm" busy={revoke.isPending && revoke.variables === i.id} onClick={() => revoke.mutate(i.id)}>Cancel invitation</Button>}</li>))}</ul>
          </Section>)}
      </div>
      {inviting && <InviteDialog base={base} onClose={() => setInviting(false)} onDone={() => { setInviting(false); refresh(); }} />}
    </>
  );
}

function InviteDialog({ base, onClose, onDone }: { base: string; onClose: () => void; onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('member');
  const invite = useMutation({ mutationFn: () => api.post(`${base}/invitations`, { email, role }), onSuccess: onDone });
  return (
    <Dialog title="Invite someone" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); invite.mutate(); }} className="space-y-4">
        <Field label="Work email"><Input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" /></Field>
        <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value)}>{roleOptions()}</Select></Field>
        {invite.isError && <Notice tone="danger">{errorText(invite.error, 'The invitation was not sent.')}</Notice>}
        <DialogActions><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!email} busy={invite.isPending}>Send invitation</Button></DialogActions>
      </form>
    </Dialog>
  );
}
