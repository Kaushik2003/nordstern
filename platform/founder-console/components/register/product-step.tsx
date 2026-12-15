'use client';

import { useFormContext } from 'react-hook-form';
import { Choice, Field, Input } from '@nordstern/shared-ui';
import type { OnboardingFormValues } from '@/lib/validations/onboarding';
import { RAILS } from '@/lib/onboarding/availability';

// The stored values are part of the API contract, so only the labels are ours to write.
const FEES = [
  { value: 'Percentage Fee Only', title: 'Percentage', desc: 'A share of each order' },
  { value: 'Flat Fee Only', title: 'Flat fee', desc: 'The same amount each time' },
  { value: 'Hybrid Fee (Flat + %)', title: 'Both', desc: 'Flat amount plus a percentage' },
] as const;

export function ProductStep() {
  const { register, watch, formState: { errors } } = useFormContext<OnboardingFormValues>();
  const e = errors.product;
  const fee = watch('product.feeArchitectureType');
  const fiat = watch('companyProfile.supportedFiat') || 'INR';
  const money = (name: 'minTransactionBound' | 'maxTransactionBound' | 'flatFeeValue' | 'percentageFeeValue') => <Input inputMode="decimal" type="number" step="any" min="0" aria-invalid={!!e?.[name]} {...register(`product.${name}`)} />;
  const problem = (m?: string) => m && <p role="alert" className="mt-2 text-[13px] text-danger">{m}</p>;

  return (
    <div className="space-y-10">
      <section className="rounded-md bg-warning-bg px-4 py-3 text-sm leading-relaxed text-warning">
        <b className="font-semibold">This is a test anchor.</b> It runs on the Stellar test network, so no real money moves. Real-money anchors are not open yet.
      </section>
      <fieldset>
        <legend className="text-base font-semibold">How will customers pay?</legend>
        <p className="mb-4 mt-1 text-sm text-subtle">Choose all that apply.</p>
        <div className="grid gap-3 sm:grid-cols-2">{RAILS.filter((r) => r.available).map((r) => <Choice key={r.value} type="checkbox" value={r.value} title={r.label.replace(' (India)', '')} {...register('product.supportedRails')} />)}</div>
        {problem(e?.supportedRails?.message)}
      </fieldset>
      <fieldset className="grid gap-5 sm:grid-cols-2">
        <legend className="mb-4 text-base font-semibold">What order sizes do you expect?</legend>
        <Field label="Smallest order" unit={fiat} error={e?.minTransactionBound?.message}>{money('minTransactionBound')}</Field>
        <Field label="Largest order" unit={fiat} error={e?.maxTransactionBound?.message}>{money('maxTransactionBound')}</Field>
      </fieldset>
      <fieldset>
        <legend className="text-base font-semibold">How do you plan to charge?</legend>
        <p className="mb-4 mt-1 text-sm text-subtle">For our review only. Test anchors do not charge a fee.</p>
        <div className="grid gap-3 sm:grid-cols-3">{FEES.map((f) => <Choice key={f.value} type="radio" value={f.value} title={f.title} desc={f.desc} {...register('product.feeArchitectureType')} />)}</div>
        {problem(e?.feeArchitectureType?.message)}
        {fee && (
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {fee !== 'Percentage Fee Only' && <Field label="Flat fee" unit={fiat} error={e?.flatFeeValue?.message}>{money('flatFeeValue')}</Field>}
            {fee !== 'Flat Fee Only' && <Field label="Percentage" unit="%" error={e?.percentageFeeValue?.message}>{money('percentageFeeValue')}</Field>}
          </div>
        )}
      </fieldset>
    </div>
  );
}
