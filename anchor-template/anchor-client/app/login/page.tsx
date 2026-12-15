'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { customer as api, ApiError } from '@/lib/customer';
import { useBrand } from '@/components/brand-context';
import { useCustomer } from '@/components/customer-context';
import { Badge, Button, Field, Input, Notice } from '@/components/ui';
import { BrandMark } from '@/components/brand-mark';
import { ProvisionedByNordStern } from '@/components/ecosystem';
import { blueprint, Scene } from '@/components/iso';

const RESEND_AFTER = 30;

export default function LoginPage() {
  const brand = useBrand();
  const router = useRouter();
  const { customer, loading: sessionLoading, setCustomer } = useCustomer();
  const [step, setStep] = useState<'email' | 'code' | 'name'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);

  // Already signed in: skip this screen, unless we are asking a new customer for a name.
  useEffect(() => { if (!sessionLoading && customer && step !== 'name') router.replace('/home'); }, [customer, sessionLoading, router, step]);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function run(fallback: string, work: () => Promise<void>) {
    setBusy(true); setError('');
    try { await work(); }
    catch (err) { setError(err instanceof ApiError ? err.message : fallback); }
    finally { setBusy(false); }
  }

  const sendCode = () => run('We could not send the code. Check your connection and try again.', async () => {
    await api.requestOtp(email.trim(), brand.name);
    setStep('code'); setCode(''); setWait(RESEND_AFTER);
  });

  const verify = () => run('We could not check the code. Try again.', async () => {
    const { customer: c, isNew } = await api.verifyOtp(email.trim(), code);
    // Ask new or unnamed customers for a name; everyone else goes straight in.
    if (isNew || !c.fullName) setStep('name');
    setCustomer(c);
    if (!isNew && c.fullName) router.replace('/home');
  });

  const saveName = () => run('We could not save your name. Try again or skip for now.', async () => {
    const trimmed = name.trim();
    if (trimmed) setCustomer(await api.updateProfile({ fullName: trimmed }));
    router.replace('/home');
  });

  const submit = (work: () => void) => (e: React.FormEvent) => { e.preventDefault(); work(); };

  return (
    <div className="sign-in-page">
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-5 py-5 sm:px-8">
        <span className="flex items-center gap-3 text-lg font-semibold text-ink"><BrandMark size={34} />{brand.name}</span>
        <Badge tone={brand.network === 'mainnet' ? 'success' : 'neutral'}>{brand.network === 'mainnet' ? 'Mainnet' : 'Testnet'}</Badge>
      </header>

      <main className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center px-5 pb-16 pt-8">
        {step === 'email' && (
          <form onSubmit={submit(sendCode)} className="space-y-5">
            <div>
              <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Sign in to {brand.name}</h1>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">We email you a 6-digit code. There is no password to remember.</p>
            </div>
            <Field label="Email address">
              <Input type="email" name="email" required autoFocus autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {error && <Notice tone="danger">{error}</Notice>}
            <Button type="submit" size="block" busy={busy} disabled={!email.trim()}>{busy ? 'Sending code' : 'Email me a code'}</Button>
            <p className="text-[13px] leading-relaxed text-muted">New here? The same step creates your account. You connect a wallet later.</p>
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={submit(verify)} className="space-y-5">
            <div>
              <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Check your email</h1>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">
                Enter the 6-digit code sent to <b className="font-semibold text-ink">{email.trim()}</b>.{' '}
                <button type="button" className="link" onClick={() => { setStep('email'); setError(''); }}>Change email</button>
              </p>
            </div>
            <Field label="Sign-in code">
              <Input className="otp" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus required maxLength={6} placeholder="000000"
                aria-invalid={!!error} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }} />
            </Field>
            {error && <Notice tone="danger">{error}</Notice>}
            <Button type="submit" size="block" busy={busy} disabled={code.length !== 6}>{busy ? 'Checking code' : 'Sign in'}</Button>
            <p className="text-sm text-muted">
              {wait > 0
                ? <>No email yet? Check spam, or send a new code in {wait}s.</>
                : <>No email yet? <button type="button" className="link" disabled={busy} onClick={sendCode}>Send a new code</button></>}
            </p>
          </form>
        )}

        {step === 'name' && (
          <form onSubmit={submit(saveName)} className="space-y-5">
            <div>
              <h1 className="text-[28px] font-semibold tracking-[-0.025em]">What should we call you?</h1>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">You can change this later in your profile.</p>
            </div>
            <Field label="Your name">
              <Input name="name" autoFocus autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            {error && <Notice tone="danger">{error}</Notice>}
            <Button type="submit" size="block" busy={busy} disabled={!name.trim()}>Continue</Button>
            <Button type="button" variant="ghost" size="block" onClick={() => router.replace('/home')}>Skip for now</Button>
          </form>
        )}
      </main>

      <footer className="flex justify-center border-t border-line py-4"><ProvisionedByNordStern /></footer>
    </div>
    <div aria-hidden className="sign-in-art" style={blueprint}><Scene part="wallet" className="w-full max-w-[640px]" /></div>
    </div>
  );
}
