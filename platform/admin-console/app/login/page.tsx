'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@nordstern/shared-auth';
import { Button, errorText, Field, Input, Notice, SignInFrame } from '@nordstern/shared-ui';

// Staff sign-in. A username and password shared by the team, separate from operator and customer
// accounts. GO-LIVE: replace with named staff accounts and a second factor.
export default function AdminLoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.post('/admin/login', { username: username.trim(), password }); router.replace('/'); }
    catch (err) { setError(errorText(err, 'We could not sign you in. Try again.')); }
    finally { setBusy(false); }
  }

  return (
    <SignInFrame name="Admin" title="Staff sign-in" desc="For the NordStern team. Founders and operators sign in on their own consoles.">
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label="Username"><Input autoFocus autoComplete="username" autoCapitalize="none" className="h-11 text-base" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" className="h-11 text-base" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" className="h-11 w-full text-[15px]" busy={busy} disabled={!username || !password}>Sign in</Button>
      </form>
    </SignInFrame>
  );
}
