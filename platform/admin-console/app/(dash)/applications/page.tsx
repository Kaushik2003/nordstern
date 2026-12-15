'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@nordstern/shared-auth';
import { Button, Dialog, DialogActions, errorText, Notice, PageHeader, RowButton, rowClass, Section, Segmented, Table, TBody, TD, TH, THead, toast, TR } from '@nordstern/shared-ui';
import { formatDate } from '@/lib/format';
import { Listing, NetworkBadge, Refresh, Two } from '@/components/ui';
import { ApplicationPanel, InviteBadge, type Application, type Invitation } from '@/components/application-panel';

interface Approved { applicationId: string; email: string; rawToken: string }
type Filter = 'applied' | 'approved' | 'rejected' | 'all';

// Redeeming happens on the founder console, which is a different address from this one.
const founderBase = () => process.env.NEXT_PUBLIC_FOUNDER_URL || (typeof window !== 'undefined' ? window.location.origin : '');

export default function ApplicationsPage() {
  const [apps, setApps] = useState<Application[]>([]);
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>('applied');
  const [openId, setOpenId] = useState<string | null>(null);
  const [approved, setApproved] = useState<Approved | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, i] = await Promise.all([api.get<Application[]>('/admin/applications'), api.get<Invitation[]>('/admin/invitations')]);
      setApps(a); setInvites(i); setError('');
    } catch (e) { setError(errorText(e, 'Failed to load')); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function decide(id: string, action: 'approve' | 'reject') {
    setBusy(true); setActionError('');
    try {
      const res = await api.post<Approved>(`/admin/applications/${id}/${action}`);
      setOpenId(null); // close first, so the one-time link is not covered
      if (action === 'approve') { setApproved(res); setCopied(false); }
      else toast.success(`${apps.find((a) => a.id === id)?.profile?.legalEntityName || 'Application'} rejected`);
      await load();
    } catch (e) { setActionError(errorText(e, `We could not ${action} this application. Try again.`)); } finally { setBusy(false); }
  }

  const inviteFor = new Map(invites.map((i) => [i.applicationId, i]));
  const count = (f: Filter) => (f === 'all' ? apps.length : apps.filter((a) => a.status === f).length);
  const rows = filter === 'all' ? apps : apps.filter((a) => a.status === filter);
  const open = apps.find((a) => a.id === openId);
  const link = approved ? `${founderBase()}/redeem?token=${approved.rawToken}` : '';

  return (
    <>
      <PageHeader title="Applications" desc="Businesses asking to run an anchor. Read the application, then approve or reject it."><Refresh onClick={() => void load()} busy={loading} /></PageHeader>
      <div className="mb-4"><Segmented label="Filter applications" value={filter} onChange={setFilter} options={[{ key: 'applied', label: 'To review', count: count('applied') }, { key: 'approved', label: 'Approved', count: count('approved') }, { key: 'rejected', label: 'Rejected', count: count('rejected') }, { key: 'all', label: 'All', count: count('all') }]} /></div>
      <Section flush>
        <Listing state={{ loading, error, reload: load }} what="applications" count={rows.length} empty={filter === 'applied' ? { title: 'Nothing to review', body: 'New applications appear here as founders send them.' } : { title: 'No applications here' }}>
          <Table>
            <THead><TR><TH>Business</TH><TH>Contact</TH><TH>Network</TH><TH>Status</TH><TH className="text-right">Received</TH></TR></THead>
            <TBody>
              {rows.map((a) => (
                <TR key={a.id} className={rowClass(openId === a.id)} onClick={() => { setActionError(''); setOpenId(a.id); }}>
                  <TD><RowButton>{a.profile?.legalEntityName || 'No business name'}</RowButton></TD>
                  <TD><Two a={a.profile?.contactPerson || 'No contact name'} b={a.profile?.businessEmail} /></TD>
                  <TD><NetworkBadge value={a.product?.mode === 'production' ? 'mainnet' : 'testnet'} /></TD>
                  <TD><InviteBadge app={a} invite={inviteFor.get(a.id)} /></TD>
                  <TD className="text-right text-subtle">{formatDate(a.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Listing>
      </Section>

      {open && <ApplicationPanel app={open} invite={inviteFor.get(open.id)} busy={busy} error={actionError} onDecide={(x) => void decide(open.id, x)} onClose={() => setOpenId(null)} />}

      {approved && (
        <Dialog title="Application approved" onClose={() => setApproved(null)}>
          <p className="text-[15px] leading-relaxed text-subtle">We are emailing the launch link to <span className="break-words font-medium text-ink">{approved.email}</span>. It works once and expires after 7 days.</p>
          <details className="mt-4 text-sm">
            <summary className="w-fit text-brand-700 underline-offset-4 hover:underline">If the email does not arrive</summary>
            <p className="mt-3 text-subtle">Copy the link now and send it to them yourself. We do not keep it, so you cannot see it again.</p>
            <code className="mt-3 block max-h-24 overflow-auto break-all rounded-md bg-surface px-3 py-2.5 text-[13px]">{link}</code>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy link'}</Button>
            {copied && <Notice className="mt-3">Anyone with this link can launch the anchor.</Notice>}
          </details>
          <DialogActions><Button onClick={() => setApproved(null)}>Done</Button></DialogActions>
        </Dialog>
      )}
    </>
  );
}
