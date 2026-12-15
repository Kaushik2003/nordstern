'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api } from '@nordstern/shared-auth';
import { Button, errorText, Field, Input, Notice, SignInFrame } from '@nordstern/shared-ui';

const link = 'text-brand-700 underline-offset-4 hover:underline';

// Founder sign-in: email and a one-time code. There is no password.
export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(fn: () => Promise<unknown>, fallback: string) {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(errorText(e, fallback)); } finally { setBusy(false); }
  }
  const sendCode = () => run(async () => { await api.post('/auth/otp/request', { email: email.trim() }); setStep('code'); }, 'We could not send the code. Try again.');
  const verify = () => run(async () => { await api.post('/auth/otp/verify', { email: email.trim(), code }); router.push('/overview'); }, 'That code did not work. Check it and try again.');

  return (
    <SignInFrame name="Founder" title={step === 'email' ? 'Sign in' : 'Enter your code'}
      desc={step === 'email' ? 'We will email you a one-time code. There is no password.' : <>We sent a 6-digit code to <span className="break-words text-ink">{email}</span>.</>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); (step === 'email' ? sendCode : verify)(); }}>
        {step === 'email'
          ? <Field label="Work email"><Input type="email" required autoFocus autoComplete="email" className="h-11 text-base" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          : <Field label="6-digit code"><Input key="code" inputMode="numeric" autoFocus autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="h-12 text-center text-xl tracking-[0.35em] tabular-nums" /></Field>}
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" className="h-11 w-full text-[15px]" disabled={step === 'email' ? !email : code.length < 6} busy={busy}>{step === 'email' ? 'Email me a code' : 'Sign in'}</Button>
        {step === 'code'
          ? <div className="flex justify-between text-sm"><button type="button" className={link} onClick={() => { setStep('email'); setCode(''); setError(''); }}>Use another email</button><button type="button" disabled={busy} className={link} onClick={sendCode}>Send a new code</button></div>
          : <p className="text-sm text-subtle">No account yet? <Link className={link} href="/">Apply for an anchor</Link></p>}
      </form>
    </SignInFrame>
  );
}
