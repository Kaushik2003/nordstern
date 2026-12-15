'use client';

import { useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { ImageIcon, Loader2, Upload } from 'lucide-react';
import { Button, buttonVariants, Choice, cn, errorText, Field, Input, Notice, Row, Rows, Section } from '@nordstern/shared-ui';
import type { RedeemForm } from '@/lib/validations/redeem';
import { type Network } from './screens';

export type SubdomainState = 'idle' | 'checking' | 'available' | 'taken' | 'reserved' | 'invalid';

const useStep = () => {
  const f = useFormContext<RedeemForm>();
  const { errors } = f.formState;
  return { ...f, errors, input: (name: keyof RedeemForm) => ({ ...f.register(name), 'aria-invalid': !!errors[name] }) };
};

export function TokenStep() {
  const { input, errors } = useStep();
  return <Field label="Invitation token" error={errors.token?.message}><Input autoFocus autoComplete="off" spellCheck={false} className="font-mono" {...input('token')} /></Field>;
}

export function AddressStep({ state }: { state: SubdomainState }) {
  const { input, errors, watch } = useStep();
  const slug = watch('subdomain');
  const taken = state === 'taken' ? 'Another anchor has this address. Try a different one.' : state === 'reserved' ? 'We keep this address for our own use. Try a different one.' : undefined;
  const hint = state === 'checking' ? 'Checking if it is free…' : state === 'available' ? <span className="text-success">{slug}.nordstern.live is free.</span> : 'Customers open this address. You cannot change it after launch.';
  return (
    <div className="space-y-6">
      <Field label="Your full name" error={errors.fullName?.message} hint="Shown on your operator account."><Input autoComplete="name" {...input('fullName')} /></Field>
      <Field label="Web address" unit=".nordstern.live" error={errors.subdomain?.message ?? taken} hint={<span aria-live="polite">{hint}</span>}><Input autoCapitalize="none" spellCheck={false} placeholder="yourname" {...input('subdomain')} /></Field>
    </div>
  );
}

export function AssetStep({ network }: { network: Network }) {
  const { input, errors, watch } = useStep();
  const own = watch('assetModel') === 'self-issued';
  const unit = own ? watch('assetCode') || 'tokens' : 'USDC';
  return (
    <div className="space-y-9">
      <fieldset>
        <legend className="mb-3 text-base font-semibold">Which asset will customers buy?</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Choice type="radio" value="external" title="USDC" desc="Issued by Circle. The rupee price follows an exchange-rate feed." {...input('assetModel')} />
          <Choice type="radio" value="self-issued" disabled={network !== 'testnet'} title="A test token of your own" desc={network === 'testnet' ? 'We create it for this anchor. You set a fixed rupee price.' : 'Available on testnet only.'} {...input('assetModel')} />
        </div>
        {own && (
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <Field label="Code" error={errors.assetCode?.message} hint="Up to 12 letters or numbers."><Input autoCapitalize="characters" spellCheck={false} {...input('assetCode')} /></Field>
            <Field label="Name" optional><Input {...input('assetName')} /></Field>
            <Field label="Price of one token" unit="INR" error={errors.assetPriceInr?.message}><Input type="number" step="0.01" min="0" inputMode="decimal" {...input('assetPriceInr')} /></Field>
          </div>
        )}
      </fieldset>
      <fieldset>
        <legend className="text-base font-semibold">Purchase limits</legend>
        <p className="mb-4 mt-1 text-sm leading-relaxed text-subtle">Applied to every purchase. Leave them empty to use our test limits. You can change them later in the operator console.</p>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Smallest purchase" optional unit={unit} error={errors.minTxn?.message}><Input type="number" step="any" min="0" inputMode="decimal" {...input('minTxn')} /></Field>
          <Field label="Largest purchase" optional unit={unit} error={errors.maxTxn?.message}><Input type="number" step="any" min="0" inputMode="decimal" {...input('maxTxn')} /></Field>
        </div>
      </fieldset>
      <p className="text-sm text-subtle">Customers pay and are paid in Indian rupees, the only currency available today.</p>
    </div>
  );
}

// Uploads to POST /blob-upload and hands back the public URL the form stores as `logoUrl`.
function LogoUpload({ value, onChange }: { value?: string; onChange: (url: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function pick(file: File) {
    setError(''); setBusy(true);
    try {
      const body = new FormData(); body.append('file', file);
      const res = await fetch('/blob-upload', { method: 'POST', body });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.url) throw new Error(j.error || 'We could not upload that file. Try another.');
      onChange(j.url);
    } catch (e) { setError(errorText(e, 'We could not upload that file. Try another.')); } finally { setBusy(false); }
  }
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">Logo <span className="font-normal text-subtle">(optional)</span></p>
      <div className="flex flex-wrap items-center gap-4">
        <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-surface">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {value ? <img src={value} alt="Your logo" className="size-full object-contain" /> : <ImageIcon className="size-5 text-subtle" aria-hidden />}
        </span>
        <label className={cn(buttonVariants({ variant: 'outline' }), 'cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-700')}>
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}{busy ? 'Uploading' : value ? 'Replace' : 'Upload a logo'}
          <input type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.currentTarget.value = ''; }} />
        </label>
        {value && !busy && <Button variant="ghost" onClick={() => onChange('')}>Remove</Button>}
      </div>
      {error ? <p role="alert" className="mt-1.5 text-[13px] text-danger">{error}</p> : <p className="mt-1.5 text-[13px] text-subtle">Square, under 2 MB. SVG or a PNG with a clear background works best.</p>}
    </div>
  );
}

export function BrandStep() {
  const { input, errors, watch, setValue } = useStep();
  return (
    <div className="space-y-6">
      <Field label="Name customers see" optional hint="Without one, we show your registered business name."><Input {...input('displayName')} /></Field>
      <Field label="Support email" error={errors.supportEmail?.message} hint="Shown to customers who need help with an order."><Input type="email" placeholder="support@company.com" {...input('supportEmail')} /></Field>
      <LogoUpload value={watch('logoUrl')} onChange={(url) => setValue('logoUrl', url, { shouldValidate: true })} />
      <Field label="Website" optional error={errors.websiteUrl?.message}><Input type="url" placeholder="https://" {...input('websiteUrl')} /></Field>
    </div>
  );
}

export function PaymentStep({ network }: { network: Network }) {
  const { input, errors, watch } = useStep();
  const live = (watch('razorpayKeyId') ?? '').trim().startsWith('rzp_live_');
  return (
    <div className="space-y-6">
      <Field label="Razorpay key ID" error={errors.razorpayKeyId?.message} hint="In Razorpay, open Account and settings, then API keys."><Input autoComplete="off" spellCheck={false} placeholder="rzp_test_" className="font-mono" {...input('razorpayKeyId')} /></Field>
      {live && network === 'testnet' && <Notice tone="warning">This is a live key, so customers would pay with real money and receive test USDC. Switch Razorpay to test mode and use a key that starts with rzp_test_.</Notice>}
      <Field label="Razorpay key secret" error={errors.razorpayKeySecret?.message} hint="Kept in our secret store. Nobody can read it back, including you."><Input type="password" autoComplete="new-password" className="font-mono" {...input('razorpayKeySecret')} /></Field>
      <details className="text-sm" open={!!(errors.cashfreeAppId || errors.cashfreeSecretKey) || undefined}>
        <summary className="w-fit text-brand-700 underline-offset-4 hover:underline">Add Cashfree as well</summary>
        <div className="mt-4 grid gap-5 sm:grid-cols-2">
          <Field label="Cashfree app ID" error={errors.cashfreeAppId?.message}><Input autoComplete="off" className="font-mono" {...input('cashfreeAppId')} /></Field>
          <Field label="Cashfree secret key" error={errors.cashfreeSecretKey?.message}><Input type="password" autoComplete="new-password" className="font-mono" {...input('cashfreeSecretKey')} /></Field>
        </div>
      </details>
    </div>
  );
}

export function ReviewStep({ network }: { network: Network }) {
  const v = useFormContext<RedeemForm>().getValues();
  const own = v.assetModel === 'self-issued';
  const unit = own ? v.assetCode : 'USDC';
  const limits = v.minTxn && v.maxTxn ? `${v.minTxn} to ${v.maxTxn} ${unit}` : v.minTxn ? `From ${v.minTxn} ${unit}` : v.maxTxn ? `Up to ${v.maxTxn} ${unit}` : 'Our test limits';
  return (
    <>
      <Section>
        <Rows>
          <Row label="Web address">{v.subdomain}.nordstern.live</Row>
          <Row label="Network">{network === 'testnet' ? 'Stellar testnet, no real money' : 'Stellar mainnet, real money'}</Row>
          <Row label="Asset">{own ? `${v.assetCode}, ₹${v.assetPriceInr} each` : 'USDC'}</Row>
          <Row label="Purchase limits">{limits}</Row>
          <Row label="Name customers see">{v.displayName || 'Your registered business name'}</Row>
          <Row label="Support email">{v.supportEmail}</Row>
          <Row label="Payments">{[`Razorpay, ${v.razorpayKeyId?.startsWith('rzp_live_') ? 'live' : 'test'} key`, v.cashfreeAppId && 'Cashfree'].filter(Boolean).join(' and ')}</Row>
          <Row label="Operator">{v.fullName}</Row>
        </Rows>
      </Section>
      <p className="mt-5 text-sm leading-relaxed text-subtle">The web address and asset are fixed once you launch. You can change the rest in the operator console.</p>
    </>
  );
}
