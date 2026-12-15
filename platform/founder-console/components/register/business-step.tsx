'use client';

import { useEffect, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { Field, Input, Select } from '@nordstern/shared-ui';
import { isPublicEmail, type OnboardingFormValues } from '@/lib/validations/onboarding';

export function BusinessStep({ onEmailTakenChange }: { onEmailTakenChange: (taken: boolean) => void }) {
  const { register, watch, formState: { errors } } = useFormContext<OnboardingFormValues>();
  const e = errors.companyProfile;
  const email = (watch('companyProfile.businessEmail') ?? '').trim().toLowerCase();
  const [check, setCheck] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');

  // Say now, not at the end, if this email already has an account. If the check fails, carry on:
  // the server checks again when the application is sent.
  useEffect(() => {
    onEmailTakenChange(false);
    if (!/.+@.+\..+/.test(email)) { setCheck('idle'); return; }
    setCheck('checking');
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/v1/applications/email-available?email=${encodeURIComponent(email)}`, { signal: ctrl.signal });
        const taken = (await r.json()).available === false;
        setCheck(taken ? 'taken' : 'available'); onEmailTakenChange(taken);
      } catch (err) { if ((err as Error).name !== 'AbortError') setCheck('idle'); }
    }, 450);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [email, onEmailTakenChange]);

  const emailError = e?.businessEmail?.message ?? (check === 'taken' ? 'This email already has an account. Sign in instead, or use another email.' : undefined);
  const emailHint = check === 'checking' ? 'Checking this email…' : isPublicEmail(email) ? 'This works for a test anchor. A company address makes review quicker.' : 'We send the invitation here, and you sign in with it.';

  return (
    <div className="space-y-10">
      <fieldset className="grid gap-5 sm:grid-cols-2">
        <legend className="mb-4 text-base font-semibold">You</legend>
        <Field label="Full name" error={e?.contactPerson?.message}><Input autoComplete="name" aria-invalid={!!e?.contactPerson} {...register('companyProfile.contactPerson')} /></Field>
        <Field label="Work email" error={emailError} hint={<span aria-live="polite">{emailHint}</span>}><Input type="email" autoComplete="email" placeholder="you@company.com" aria-invalid={!!emailError} {...register('companyProfile.businessEmail')} /></Field>
      </fieldset>
      <fieldset className="grid gap-5 sm:grid-cols-2">
        <legend className="mb-4 text-base font-semibold">The business</legend>
        <Field label="Registered name" error={e?.legalEntityName?.message}><Input autoComplete="organization" aria-invalid={!!e?.legalEntityName} {...register('companyProfile.legalEntityName')} /></Field>
        <Field label="Website" optional error={e?.corporateWebsiteUrl?.message}><Input type="url" autoComplete="url" placeholder="https://" aria-invalid={!!e?.corporateWebsiteUrl} {...register('companyProfile.corporateWebsiteUrl')} /></Field>
        <Field label="Registration" optional>
          <Select {...register('companyProfile.businessRegistrationStatus')}>
            <option value="">Choose one</option><option value="registered">Registered</option><option value="in_progress">In progress</option><option value="not_registered">Not registered yet</option>
          </Select>
        </Field>
        <Field label="Registration number" optional><Input placeholder="CIN or GSTIN" {...register('companyProfile.companyRegistrationNumber')} /></Field>
      </fieldset>
      <p className="max-w-[60ch] text-sm leading-relaxed text-subtle">Your anchor will serve customers in India and settle in Indian rupees. Those are the only options today, so we have filled them in.</p>
    </div>
  );
}
