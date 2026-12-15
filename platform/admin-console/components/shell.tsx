'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@nordstern/shared-auth';
import { ConsoleShell, LoadError, RowsSkeleton } from '@nordstern/shared-ui';
import { navSections } from '@/lib/nav';

/**
 * Session guard and frame. The admin realm has no refresh token (shared-auth skips refresh for
 * `/admin/*`), so a 401 means signing in again. Any other failure is shown, not treated as signed in.
 */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setFailed(false);
    api.get<{ username: string }>('/admin/me').then((me) => setUsername(me.username), (e) => {
      if (e instanceof ApiError && e.status === 401) router.replace('/login'); else setFailed(true);
    });
  }, [router, attempt]);

  async function signOut() {
    await api.post('/admin/logout').catch(() => {});
    router.replace('/login');
  }

  if (failed) return <main className="mx-auto max-w-xl py-24"><LoadError what="your session" retry={() => setAttempt((n) => n + 1)} /></main>;
  if (!username) return <div className="mx-auto max-w-3xl py-24"><RowsSkeleton rows={4} /></div>;
  return <ConsoleShell name="Admin" context="NordStern staff" user={username} sections={navSections} onSignOut={signOut}>{children}</ConsoleShell>;
}
