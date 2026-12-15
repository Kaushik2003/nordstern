'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { api } from '@nordstern/shared-auth';
import { Button, errorText, Notice, RowsSkeleton } from '@nordstern/shared-ui';
import { recheckAsTyped } from '@/lib/validations/recheck';
import { LaunchFrame, Launched, Message, Provisioning, Title, type Evidence, type Network } from '@/components/redeem/screens';
import { AddressStep, AssetStep, BrandStep, PaymentStep, ReviewStep, TokenStep, type SubdomainState } from '@/components/redeem/steps';
import { redeemSchema, type RedeemForm } from '@/lib/validations/redeem';

type StepId = 'token' | 'address' | 'asset' | 'brand' | 'payment' | 'review';
const COPY: Record<StepId, { title: string; desc: string; fields: (keyof RedeemForm)[] }> = {
  token: { title: 'Paste your invitation token', desc: 'It is in your approval email. Opening the link in that email fills it in for you.', fields: ['token'] },
  address: { title: 'Set up your anchor', desc: 'Your application was approved. Have a support email and your Razorpay test keys ready.', fields: ['fullName', 'subdomain'] },
  asset: { title: 'What customers can buy', desc: 'Choose the asset and how much of it one purchase may be.', fields: ['assetModel', 'assetCode', 'assetName', 'assetPriceInr', 'settlementCurrency', 'minTxn', 'maxTxn'] },
  brand: { title: 'How customers see you', desc: 'These appear in your customer app and emails.', fields: ['displayName', 'supportEmail', 'logoUrl', 'websiteUrl'] },
  payment: { title: 'Collect rupee payments', desc: 'Customers pay you through your own Razorpay account.', fields: ['razorpayKeyId', 'razorpayKeySecret', 'cashfreeAppId', 'cashfreeSecretKey'] },
  review: { title: 'Check and launch', desc: 'Setup starts when you launch, and this invitation is then used up.', fields: [] },
};
const INVALID = 'This invitation is not valid. It may have expired or been used already.';

/** Is this invitation real, unused and in date, and which network is it for? */
async function checkToken(token: string) {
  const r = await api.get<{ network?: string; name?: string; businessName?: string }>(`/anchor-invitations/verify?token=${encodeURIComponent(token)}`);
  return { network: (r.network === 'mainnet' ? 'mainnet' : 'testnet') as Network, name: r.name ?? '', businessName: r.businessName ?? '' };
}

/** Reads the new anchor's public file, so the last screen shows what is actually published. */
async function loadEvidence(domain: string): Promise<Evidence | null> {
  try {
    const res = await fetch(`https://${domain}/.well-known/stellar.toml`, { cache: 'no-store' });
    if (!res.ok) return null;
    const t = await res.text();
    const get = (k: string) => new RegExp(`${k}\\s*=\\s*"([^"]+)"`).exec(t)?.[1];
    return { assetCode: get('code'), issuer: get('issuer'), webAuth: get('WEB_AUTH_ENDPOINT'), network: get('NETWORK_PASSPHRASE')?.includes('Test') ? 'testnet' : 'public' };
  } catch { return null; }
}

function Redeem() {
  const router = useRouter();
  const params = useSearchParams();
  const urlToken = params.get('token') ?? '';
  // Development only: ?network=testnet|mainnet shows the form without an invitation. The server
  // still checks the token and the network, so this changes what is shown and nothing else.
  const previewNet = process.env.NODE_ENV !== 'production' ? params.get('network') : null;
  const preview = previewNet === 'testnet' || previewNet === 'mainnet';

  const steps: StepId[] = [...(urlToken || preview ? [] : ['token' as const]), 'address', 'asset', 'brand', 'payment', 'review'];
  const [index, setIndex] = useState(0);
  const id = steps[index];
  const [invite, setInvite] = useState<'checking' | 'valid' | 'invalid'>(urlToken && !preview ? 'checking' : 'valid');
  const [network, setNetwork] = useState<Network>(preview ? (previewNet as Network) : 'testnet');
  const [known, setKnown] = useState(preview); // the network is only shown once the invitation confirms it
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<'form' | 'provisioning' | 'review-wait' | 'done'>('form');
  const [job, setJob] = useState<{ stage: string | null; domain: string | null; failed?: string }>({ stage: null, domain: null });
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [sub, setSub] = useState<SubdomainState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const top = useRef<HTMLDivElement>(null);

  const form = useForm<RedeemForm>({
    resolver: zodResolver(redeemSchema), mode: 'onTouched',
    defaultValues: { token: urlToken, subdomain: '', fullName: '', assetModel: 'external', settlementCurrency: 'INR', supportEmail: '', razorpayKeyId: '', razorpayKeySecret: '' },
  });
  const { getValues, setValue, trigger, watch } = form;
  const slug = watch('subdomain');

  function accept(r: Awaited<ReturnType<typeof checkToken>>) {
    setNetwork(r.network); setKnown(true);
    if (r.network === 'mainnet') setValue('assetModel', 'external');
    // Already told to us in the application.
    if (r.name && !getValues('fullName')) setValue('fullName', r.name);
    if (r.businessName && !getValues('displayName')) setValue('displayName', r.businessName);
  }

  // A link from the email is checked before the form, so nobody fills it in for a dead invitation.
  useEffect(() => {
    if (!urlToken || preview) return;
    checkToken(urlToken).then((r) => { accept(r); setInvite('valid'); }, (e) => { setError(errorText(e, INVALID)); setInvite('invalid'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlToken, preview]);

  useEffect(() => {
    const s = slug.toLowerCase();
    if (!s) { setSub('idle'); return; }
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(s)) { setSub('invalid'); return; }
    setSub('checking');
    let stale = false;
    const t = setTimeout(async () => {
      try {
        const r = await api.get<{ available?: boolean; reason?: string }>(`/anchor-invitations/subdomain-available?slug=${encodeURIComponent(s)}`);
        if (!stale) setSub(r.available ? 'available' : r.reason === 'reserved' || r.reason === 'taken' ? r.reason : 'invalid');
      } catch { if (!stale) setSub('idle'); } // Do not block on a failed check. Launching checks again.
    }, 400);
    return () => { stale = true; clearTimeout(t); };
  }, [slug]);

  useEffect(() => () => clearTimeout(timer.current), []);

  function go(n: number) { setError(''); setIndex(n); window.scrollTo({ top: 0 }); requestAnimationFrame(() => top.current?.focus()); }

  async function next() {
    if (!(await trigger(COPY[id].fields, { shouldFocus: true }))) { recheckAsTyped(form, COPY[id].fields); return; }
    if (id === 'address' && (sub === 'taken' || sub === 'reserved')) return;
    if (id === 'token') {
      setBusy(true); setError('');
      try { accept(await checkToken(getValues('token').trim())); } catch (e) { setError(errorText(e, INVALID)); return; } finally { setBusy(false); }
    }
    go(index + 1);
  }

  async function poll(jobId: string) {
    try {
      const s = await api.get<{ status: string; stage?: string; homeDomain?: string; error?: string }>(`/anchor-invitations/status/${jobId}`);
      setJob((j) => ({ ...j, stage: s.stage ?? j.stage, domain: s.homeDomain ?? j.domain }));
      if (s.status === 'completed') { setEvidence(await loadEvidence(s.homeDomain ?? `${getValues('subdomain')}.nordstern.live`)); setPhase('done'); return; }
      if (s.status === 'failed') { setJob((j) => ({ ...j, failed: s.error || 'Setup stopped before the anchor was ready.' })); return; }
    } catch { /* a missed check is not a failure; ask again */ }
    timer.current = setTimeout(() => void poll(jobId), 3000);
  }

  const launch = form.handleSubmit(async (v) => {
    setError('');
    const credentials: Record<string, Record<string, string>> = { razorpay: { RAZORPAY_KEY_ID: v.razorpayKeyId, RAZORPAY_KEY_SECRET: v.razorpayKeySecret } };
    if (v.cashfreeAppId && v.cashfreeSecretKey) credentials.cashfree = { CASHFREE_APP_ID: v.cashfreeAppId, CASHFREE_SECRET_KEY: v.cashfreeSecretKey };
    const branding = Object.fromEntries((['displayName', 'logoUrl', 'supportEmail', 'websiteUrl'] as const).flatMap((k) => (v[k] ? [[k, v[k]]] : [])));
    try {
      const res = await api.post<{ jobId: string; provisioning?: string }>('/anchor-invitations/redeem', {
        token: v.token.trim(), subdomain: v.subdomain, fullName: v.fullName, settlementCurrency: v.settlementCurrency || 'INR',
        asset: v.assetModel === 'self-issued' ? { model: 'self-issued', code: v.assetCode, name: v.assetName || v.assetCode, priceInr: Number(v.assetPriceInr) } : { model: 'external' },
        ...(v.minTxn || v.maxTxn ? { limits: { minTxn: v.minTxn ? Number(v.minTxn) : undefined, maxTxn: v.maxTxn ? Number(v.maxTxn) : undefined } } : {}),
        credentials, branding,
      });
      if (res.provisioning === 'gated') { setPhase('review-wait'); return; }
      setJob({ stage: null, domain: null }); setPhase('provisioning'); window.scrollTo({ top: 0 });
      void poll(res.jobId);
    } catch (e) { setError(errorText(e, 'We could not start setup. Try again.')); }
  }, (errors) => { const at = steps.findIndex((s) => COPY[s].fields.some((f) => errors[f])); if (at >= 0) go(at); });

  const login = () => router.push('/login');
  if (invite === 'checking') return <LaunchFrame><p role="status" className="text-subtle">Checking your invitation…</p></LaunchFrame>;
  if (invite === 'invalid') return <Message title="This invitation does not work" action={{ label: 'Go to sign in', onClick: login }}>{error} Check that you opened the newest link we sent. If you have launched already, sign in instead.</Message>;
  if (phase === 'done') return <Launched network={network} slug={getValues('subdomain')} name={getValues('displayName')} logoUrl={getValues('logoUrl')} homeDomain={job.domain} evidence={evidence} onLogin={login} />;
  if (phase === 'review-wait') return <Message network={network} title="We have your details" action={{ label: 'Go to sign in', onClick: login }}>An anchor that moves real money needs a review before we set it up. We will email you when it is done or if we need anything.</Message>;
  if (phase === 'provisioning') return <Provisioning network={network} stage={job.stage} homeDomain={job.domain} failed={job.failed} onBack={() => setPhase('form')} />;

  const last = id === 'review';
  return (
    <LaunchFrame network={known ? network : undefined} step={{ now: index, count: steps.length }}>
      <FormProvider {...form}>
        <form noValidate onSubmit={(e) => { e.preventDefault(); if (!last) void next(); }}>
          <div ref={top} tabIndex={-1} className="outline-none"><p className="mb-2 text-sm text-subtle">Step {index + 1} of {steps.length}</p><Title desc={COPY[id].desc}>{COPY[id].title}</Title></div>
          <div className="mt-9">
            {id === 'token' && <TokenStep />}
            {id === 'address' && <AddressStep state={sub} />}
            {id === 'asset' && <AssetStep network={network} />}
            {id === 'brand' && <BrandStep />}
            {id === 'payment' && <PaymentStep network={network} />}
            {id === 'review' && <ReviewStep network={network} />}
          </div>
          {error && <Notice tone="danger" className="mt-7">{error}</Notice>}
          <div className="mt-10 flex flex-wrap items-center gap-3 border-t border-line pt-6">
            {last
              ? <Button key="launch" className="h-11 px-6 text-[15px]" busy={form.formState.isSubmitting} onClick={() => void launch()}>Launch anchor</Button>
              : <Button key="next" type="submit" className="h-11 px-6 text-[15px]" busy={busy}>Continue</Button>}
            {index > 0 && <Button variant="ghost" className="h-11" onClick={() => go(index - 1)}>Back</Button>}
          </div>
        </form>
      </FormProvider>
    </LaunchFrame>
  );
}

export default function RedeemPage() {
  return <Suspense fallback={<LaunchFrame><RowsSkeleton rows={3} /></LaunchFrame>}><Redeem /></Suspense>;
}
