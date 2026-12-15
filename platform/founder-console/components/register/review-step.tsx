'use client';

import { useFormContext } from 'react-hook-form';
import { Button, Row, Rows, Section } from '@nordstern/shared-ui';
import type { OnboardingFormValues } from '@/lib/validations/onboarding';

const REGISTRATION: Record<string, string> = { registered: 'Registered', in_progress: 'In progress', not_registered: 'Not registered yet' };

export function ReviewStep({ onEdit }: { onEdit: (step: number) => void }) {
  const { companyProfile: c, product: p } = useFormContext<OnboardingFormValues>().getValues();
  const money = (v?: string) => `${new Intl.NumberFormat('en-IN').format(Number(v || 0))} ${c.supportedFiat}`;
  const fee = [p.feeArchitectureType !== 'Percentage Fee Only' && money(p.flatFeeValue), p.feeArchitectureType !== 'Flat Fee Only' && `${p.percentageFeeValue}%`].filter(Boolean).join(' plus ');
  const edit = (step: number, what: string) => <Button variant="outline" size="sm" aria-label={`Edit ${what}`} onClick={() => onEdit(step)}>Edit</Button>;
  const blank = <span className="font-normal text-subtle">Not given</span>;

  return (
    <div className="space-y-5">
      <Section title="Your business" action={edit(0, 'your business')}>
        <Rows>
          <Row label="Name">{c.contactPerson}</Row>
          <Row label="Work email">{c.businessEmail}</Row>
          <Row label="Registered name">{c.legalEntityName}</Row>
          <Row label="Website">{c.corporateWebsiteUrl || blank}</Row>
          <Row label="Registration">{[REGISTRATION[c.businessRegistrationStatus ?? ''], c.companyRegistrationNumber].filter(Boolean).join(', ') || blank}</Row>
          <Row label="Market and currency">{c.targetMarkets.join(', ')}, {c.supportedFiat}</Row>
        </Rows>
      </Section>
      <Section title="Your anchor" action={edit(1, 'your anchor')}>
        <Rows>
          <Row label="Network">Stellar testnet, no real money</Row>
          <Row label="Customers pay by">{p.supportedRails.map((r) => r.replace(' (India)', '')).join(', ')}</Row>
          <Row label="Expected order size">{money(p.minTransactionBound)} to {money(p.maxTransactionBound)}</Row>
          <Row label="Planned fee">{fee}</Row>
        </Rows>
      </Section>
      <p className="max-w-[62ch] text-sm leading-relaxed text-subtle">We review the application and email you a link to launch. Nothing is created until you open that link, and this form never asks for payment keys.</p>
    </div>
  );
}
