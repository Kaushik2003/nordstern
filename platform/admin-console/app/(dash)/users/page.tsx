'use client';

import { useState } from 'react';
import { PageHeader, SearchField, Section, Table, TBody, TD, TH, THead, TNum, Tooltip, TR } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { formatDate, formatDateTime, timeAgo, truncate } from '@/lib/format';
import { Listing, Status, Two } from '@/components/ui';

interface UserRow { id: string; email: string; fullName: string | null; status: string; lastLoginAt: string | null; createdAt: string; orgCount: number; activeSessions: number }
interface SessionRow { id: string; userAgent: string | null; ip: string | null; lastUsedAt: string; expiresAt: string; email: string; organizationName: string | null }

/** "Chrome on Windows" from a user-agent string. The full text stays in the tooltip. */
function device(ua: string | null) {
  if (!ua) return 'Unknown';
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const o = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return [b, o].filter(Boolean).join(' on ') || truncate(ua, 28, 0);
}

export default function UsersPage() {
  const users = useAdminData<UserRow[]>('/admin/users');
  const sessions = useAdminData<SessionRow[]>('/admin/sessions');
  const [q, setQ] = useState('');
  const all = users.data ?? [], live = sessions.data ?? [];
  const rows = all.filter((u) => `${u.email} ${u.fullName ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <PageHeader title="Operators" desc="Founders and staff who run an anchor. They sign in with an emailed code, so there are no passwords to reset." />
      <div className="mb-4"><SearchField label="Search operators" value={q} onChange={setQ} placeholder="Name or email" /></div>
      <div className="space-y-12">
        <Section flush>
          <Listing state={users} what="operators" count={rows.length} empty={q ? { title: 'No match', body: 'Try part of the email.' } : { title: 'No operators yet' }}>
            <Table>
              <THead><TR><TH>Person</TH><TH>Account</TH><TH className="text-right">Organisations</TH><TH className="text-right">Signed in on</TH><TH>Last sign-in</TH><TH className="text-right">Joined</TH></TR></THead>
              <TBody>{rows.map((u) => <TR key={u.id}><TD>{u.fullName ? <Two a={u.fullName} b={u.email} /> : <Two a={u.email} />}</TD><TD><Status value={u.status} /></TD><TNum>{u.orgCount}</TNum><TNum>{u.activeSessions === 1 ? '1 device' : `${u.activeSessions} devices`}</TNum><TD className="text-subtle">{formatDate(u.lastLoginAt)}</TD><TD className="text-right text-subtle">{formatDate(u.createdAt)}</TD></TR>)}</TBody>
            </Table>
          </Listing>
        </Section>
        <Section title="Signed in now" desc="You cannot sign someone out from this console yet." flush>
          <Listing state={sessions} what="sessions" count={live.length} empty={{ title: 'Nobody is signed in' }}>
            <Table>
              <THead><TR><TH>Person</TH><TH>Device</TH><TH>IP address</TH><TH>Last active</TH><TH className="text-right">Signed out after</TH></TR></THead>
              <TBody>{live.map((s) => <TR key={s.id}><TD><Two a={s.email} b={s.organizationName} /></TD><TD><Tooltip content={s.userAgent}><span tabIndex={s.userAgent ? 0 : undefined}>{device(s.userAgent)}</span></Tooltip></TD><TD className="text-subtle tabular-nums">{s.ip ?? '—'}</TD><TD className="text-subtle">{timeAgo(s.lastUsedAt)}</TD><TD className="text-right text-subtle">{formatDateTime(s.expiresAt)}</TD></TR>)}</TBody>
            </Table>
          </Listing>
        </Section>
      </div>
    </>
  );
}
