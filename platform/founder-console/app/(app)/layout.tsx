'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { FlaskConical, LayoutDashboard } from 'lucide-react';
import { api } from '@nordstern/shared-auth';
import { ConsoleShell, RowsSkeleton, type ShellNavSection } from '@nordstern/shared-ui';
import { useMe, useMyAnchors } from '@/lib/session';

// Organisation-level only. Treasury, transactions and customers belong to each anchor's own
// operator console. Add an entry here when its page exists, not before.
const sections: ShellNavSection[] = [{ items: [
  { label: 'Anchors', href: '/overview', icon: LayoutDashboard },
  { label: 'Test wallet', href: '/wallet', icon: FlaskConical },
] }];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { data, isLoading, isError } = useMe();
  const { data: mine } = useMyAnchors();

  useEffect(() => { if (isError) router.push(`/login?redirect=${encodeURIComponent(pathname)}`); }, [isError, router, pathname]);

  async function signOut() {
    await api.post('/auth/logout').catch(() => {});
    router.push('/login');
  }

  if (isLoading || !data) return <div className="mx-auto max-w-3xl py-24"><RowsSkeleton rows={4} /></div>;
  const allTestnet = !!mine?.anchors.length && mine.anchors.every((a) => a.network === 'testnet');

  return (
    <ConsoleShell name="Founder" context={data.organizations?.[0]?.name ?? 'Your organisation'} user={data.user.fullName || data.user.email} network={allTestnet ? 'testnet' : undefined} sections={sections} onSignOut={signOut}>
      {children}
    </ConsoleShell>
  );
}
