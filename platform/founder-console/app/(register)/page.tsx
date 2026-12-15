'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { FormProvider, useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, buttonVariants, cn, errorText, Notice } from '@nordstern/shared-ui';
import { Check } from 'lucide-react';
import { recheckAsTyped } from '@/lib/validations/recheck';
import { onboardingSchema, type OnboardingFormValues } from '@/lib/validations/onboarding';
import { LIVE_COUNTRY, LIVE_FIAT } from '@/lib/onboarding/availability';
import { BusinessStep } from '@/components/register/business-step';
import { ProductStep } from '@/components/register/product-step';
import { ReviewStep } from '@/components/register/review-step';

const STEPS = [
  { title: 'Your business', desc: 'Who is applying, and the company that will run the anchor.' },
  { title: 'Your anchor', desc: 'How customers will pay, and the order sizes and fees you expect. These are plans for our review. You set the real limits when you launch.' },
  { title: 'Review and send', desc: 'Check the details. You cannot edit the application after you send it.' },
];
const FIELDS: FieldPath<OnboardingFormValues>[][] = [['companyProfile'], ['product'], []];

// Public application form. It asks only for what is stored and reviewed, and never for keys:
// payment credentials are collected after approval, on the invitation page.
export default function RegisterWizard() {
  const [step, setStep] = useState(0);
  const [furthest, setFurthest] = useState(0);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState('');
  // Set by the live check in step 1. Blocks moving on with an email that already has an account.
  const [emailTaken, setEmailTaken] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);

  const form = useForm<OnboardingFormValues>({
    resolver: zodResolver(onboardingSchema),
    mode: 'onTouched',
    defaultValues: {
      companyProfile: { legalEntityName: '', contactPerson: '', businessEmail: '', country: LIVE_COUNTRY, targetMarkets: [LIVE_COUNTRY], supportedFiat: LIVE_FIAT, corporateWebsiteUrl: '', businessRegistrationStatus: '', companyRegistrationNumber: '' },
      product: { mode: 'test', supportedRails: [], minTransactionBound: '', maxTransactionBound: '' },
    },
  });

  // Each step is a new page to a screen reader: start at its heading.
  useEffect(() => { if (first.current) { first.current = false; return; } heading.current?.focus(); window.scrollTo({ top: 0 }); }, [step, sentTo]);

  const go = useCallback((n: number) => { setError(''); setStep(n); setFurthest((f) => Math.max(f, n)); }, []);
  async function next() {
    const ok = await form.trigger(FIELDS[step], { shouldFocus: true });
    if (!ok) {
      const group = FIELDS[step][0];
      recheckAsTyped(form, Object.keys(form.getValues(group) as object).map((k) => `${group}.${k}` as FieldPath<OnboardingFormValues>));
    }
    if (ok && !(step === 0 && emailTaken)) go(step + 1);
  }

  const send = form.handleSubmit(async ({ companyProfile, product }) => {
    setError('');
    try {
      const res = await fetch('/api/v1/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyProfile, product }) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'We could not send your application. Nothing was lost, so try again.');
      setSentTo(companyProfile.businessEmail);
    } catch (e) { setError(errorText(e, 'We could not send your application. Try again.')); }
  }, (errors) => go(errors.companyProfile ? 0 : 1));

  if (sentTo) return (
    <main className="mx-auto max-w-[560px] px-5 py-20">
      <span aria-hidden className="mb-6 grid size-11 place-items-center rounded-full bg-success-bg text-success"><Check className="size-5" /></span>
      <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-[-0.025em] outline-none">We have your application</h1>
      <p className="mt-3 text-base leading-relaxed text-subtle">A person on our team reads every application. If it is approved, we will email <span className="break-words font-medium text-ink">{sentTo}</span> a link to launch your anchor. The link works once and expires after 7 days.</p>
      <p className="mt-3 text-base leading-relaxed text-subtle">To launch, you will need a support email address and Razorpay test keys.</p>
      <Link href="/login" className={buttonVariants({ variant: 'outline', className: 'mt-8' })}>Go to sign in</Link>
    </main>
  );

  const last = step === STEPS.length - 1;
  return (
    <main className="mx-auto grid max-w-[1040px] gap-x-16 px-5 py-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:py-14">
      <nav aria-label="Application steps" className="mb-8 lg:mb-0">
        <p className="mb-2 text-sm text-subtle lg:hidden">Step {step + 1} of {STEPS.length}</p>
        <ol className="steps lg:sticky lg:top-10 lg:grid lg:gap-0 lg:[&>li]:pb-0">
          {STEPS.map((s, i) => {
            const on = i === step;
            return (
              <li key={s.title} data-done={(i < furthest && !on) || undefined} aria-current={on ? 'step' : undefined} className="lg:pb-7">
                <button type="button" disabled={i > furthest} aria-label={s.title} onClick={() => go(i)} className="block w-full !min-h-0 text-left text-sm enabled:hover:text-ink max-lg:h-5"><span className="hidden pb-7 lg:block">{s.title}</span></button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="max-w-[640px]">
        <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-[-0.025em] outline-none">{STEPS[step].title}</h1>
        <p className="mt-2 text-base leading-relaxed text-subtle">{STEPS[step].desc}</p>
        <FormProvider {...form}>
          {/* Enter moves to the next step but never sends the application. */}
          <form noValidate className="mt-9" onSubmit={(e) => { e.preventDefault(); if (!last) void next(); }}>
            {step === 0 && <BusinessStep onEmailTakenChange={setEmailTaken} />}
            {step === 1 && <ProductStep />}
            {last && <ReviewStep onEdit={go} />}
            {error && <Notice tone="danger" className="mt-8">{error}</Notice>}
            <div className="mt-10 flex flex-wrap items-center gap-3 border-t border-line pt-6">
              {last
                ? <Button type="button" key="send" className="h-11 px-6 text-[15px]" busy={form.formState.isSubmitting} onClick={() => void send()}>Send application</Button>
                : <Button type="submit" key="next" className="h-11 px-6 text-[15px]">Continue</Button>}
              {step > 0 && <Button variant="ghost" className="h-11" onClick={() => go(step - 1)}>Back</Button>}
            </div>
          </form>
        </FormProvider>
      </div>
    </main>
  );
}
