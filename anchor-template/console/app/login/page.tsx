'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { errorText, Field, Input, Notice } from '@/components/ui/kit';
import { blueprint, Scene } from '@/components/iso';

// Operator sign-in: email and a one-time code, no password. Same-origin proxy to platform-api /auth/otp/*, so the
// session cookie belongs to this console's own address.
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
  const verify = () => run(async () => { await api.post('/auth/otp/verify', { email: email.trim(), code }); router.replace('/overview'); }, 'That code did not work. Check it and try again.');

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
    <main className="grid place-items-center p-5">
      <div className="sign-in w-full max-w-[400px]">
        <p className="mb-7 flex items-center gap-2.5 text-lg font-semibold tracking-[-0.015em]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/nordstern-dark.png" alt="" className="size-7 object-contain" />NordStern
        </p>
        <h1 className="text-2xl font-semibold tracking-[-0.022em]">{step === 'email' ? 'Sign in to your operator console' : 'Enter your code'}</h1>
        <p className="mt-1.5 text-[15px] leading-relaxed text-subtle">{step === 'email' ? 'We will email you a one-time code. There is no password.' : <>We sent a 6-digit code to <span className="break-words text-ink">{email}</span>.</>}</p>
        <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); (step === 'email' ? sendCode : verify)(); }}>
          {step === 'email'
            ? <Field label="Work email"><Input type="email" required autoFocus autoComplete="email" className="h-11 text-base" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            : <Field label="6-digit code"><Input key="code" inputMode="numeric" autoFocus autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="h-12 text-center text-xl tracking-[0.35em] tabular-nums" /></Field>}
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" className="h-11 w-full text-[15px]" disabled={step === 'email' ? !email : code.length < 6} busy={busy}>{step === 'email' ? 'Email me a code' : 'Sign in'}</Button>
          {step === 'code' && <div className="flex justify-between text-sm"><button type="button" className="text-brand-700 underline-offset-4 hover:underline" onClick={() => { setStep('email'); setCode(''); setError(''); }}>Use another email</button><button type="button" disabled={busy} className="text-brand-700 underline-offset-4 hover:underline" onClick={sendCode}>Send a new code</button></div>}
        </form>
      </div>
    </main>
    <div aria-hidden className="hidden place-items-center border-l border-line bg-paper p-12 lg:grid" style={blueprint}>
      <Scene part="server" className="w-full max-w-[640px]" />
    </div>
    </div>
  );
}
