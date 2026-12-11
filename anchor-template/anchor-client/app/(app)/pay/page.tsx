'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, Globe2, QrCode, ShieldCheck, Wallet as WalletIcon, XCircle } from 'lucide-react';
import { Badge, Button, Input, Panel, PanelHead, Spinner, reveal } from '@/components/ui';
import { useBrand } from '@/components/brand-context';
import { checkConnected, connect, signTransaction } from '@/lib/wallet';
import { ensureWalletLinked } from '@/lib/link-wallet';
import { PayError, TERMINAL, checkBeforeSigning, checkSigned, pay, type Corridor, type KycForm, type PayConfig, type PaymentView, type QrDetails } from '@/lib/pay';

// International QR payments ("Pay abroad"): a capability SEPARATE from Buy / Sell. Testnet only. Classic wallets only.
// The USDC amount, recipient, fees and the payment window come from the server's quote; the transaction is re-verified here before the wallet signs.

type Step = 'setup' | 'scan' | 'amount' | 'review' | 'track';
const SAMPLE_KYC: KycForm = { email: '', firstName: 'Sandbox', lastName: 'Tester', dateOfBirth: '1990-01-01', nationality: 'PH', type: 'PASSPORT', nationalId: '', expiryDate: '2032-01-01', addressLine1: '1 Test Street', city: 'Test City', countryOfResidence: 'PH', occupation: 'OCC1' };

const fmtUsdc = (s: string | null) => (s ? s : '—');
const mask = (a: string | null | undefined) => (a ? `${a.slice(0, 6)}…${a.slice(-6)}` : '—');
const money = (n: string, cur: string) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur}`;

function Notice({ tone, children }: { tone: 'info' | 'warn' | 'error' | 'ok'; children: React.ReactNode }) {
  const c = { info: 'bg-[var(--color-info-bg)] text-[var(--color-info)]', warn: 'bg-[var(--color-warning-bg)] text-[var(--color-warning)]', error: 'bg-[var(--color-danger-bg)] text-[var(--color-danger)]', ok: 'bg-[var(--color-success-bg)] text-[var(--color-success)]' }[tone];
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-xl px-4 py-3 text-sm ${c}`}>{children}</div>;
}

/** Counts down to the provider's expiry from the server-reported remaining seconds (monotonic: immune to a wrong device clock). */
function useCountdown(p: PaymentView | null) {
  const base = useRef<{ at: number; sec: number } | null>(null); const [, tick] = useState(0);
  useEffect(() => { base.current = p?.remainingSec != null ? { at: performance.now(), sec: p.remainingSec } : null; tick((n) => n + 1); }, [p?.id, p?.remainingSec, p?.state]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t); }, []);
  return base.current ? Math.max(0, Math.floor(base.current.sec - (performance.now() - base.current.at) / 1000)) : null;
}

function QrScanner({ onCode }: { onCode: (s: string) => void }) {
  const video = useRef<HTMLVideoElement>(null); const [err, setErr] = useState('');
  useEffect(() => {
    let stop = false; let stream: MediaStream | undefined; let timer: ReturnType<typeof setInterval> | undefined;
    (async () => {
      const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
      if (!BD || !navigator.mediaDevices?.getUserMedia) { setErr('Camera scanning is not supported in this browser. Paste the QR text below.'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); if (stop) return;
        if (video.current) { video.current.srcObject = stream; await video.current.play(); }
        const det = new BD({ formats: ['qr_code'] });
        timer = setInterval(async () => { try { const r = video.current ? await det.detect(video.current) : []; if (r[0]?.rawValue) { onCode(r[0].rawValue); } } catch { /* frame not ready */ } }, 400);
      } catch { setErr('Camera access was not granted. Paste the QR text below.'); }
    })();
    return () => { stop = true; if (timer) clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [onCode]);
  return err ? <p className="text-xs text-subtle">{err}</p> : <video ref={video} muted playsInline className="aspect-video w-full rounded-xl bg-black/80 object-cover" />;
}

const STATE_STEPS = [['claimed', 'Quote locked'], ['awaiting_payment', 'Approve in wallet'], ['submitted', 'Sent on Stellar'], ['onchain_confirmed', 'Confirmed on-chain'], ['processing', 'Delivering'], ['completed', 'Delivered']] as const;
const ORDER = ['order_requested', 'order_unknown', 'awaiting_payment', 'submitting', 'submitted', 'submit_unknown', 'onchain_confirmed', 'verifying', 'processing', 'completed'];
const stage = (s: string) => ({ order_requested: 0, order_unknown: 0, awaiting_payment: 1, submitting: 2, submitted: 2, submit_unknown: 2, onchain_confirmed: 3, verifying: 3, processing: 4, completed: 5 } as Record<string, number>)[s] ?? -1;

export default function PayAbroadPage() {
  const brand = useBrand(); const params = useSearchParams(); const resume = params.get('id');
  const [cfg, setCfg] = useState<PayConfig | null>(null); const [unavailable, setUnavailable] = useState(false);
  const [step, setStep] = useState<Step>('setup'); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [address, setAddress] = useState<string | null>(null); const [kycStatus, setKycStatus] = useState<string | null>(null); const [kyc, setKyc] = useState<KycForm>(SAMPLE_KYC);
  const [qr, setQr] = useState(''); const [qrInfo, setQrInfo] = useState<QrDetails | null>(null); const [amount, setAmount] = useState('');
  const [payment, setPayment] = useState<PaymentView | null>(null); const [history, setHistory] = useState<PaymentView[]>([]);
  const remaining = useCountdown(payment?.state === 'awaiting_payment' ? payment : null);
  const minSigning = cfg?.minSigningSec ?? 45;
  const canApprove = payment?.state === 'awaiting_payment' && payment.canPay && remaining !== null && remaining >= minSigning;

  const loadHistory = useCallback(() => pay.list().then((r) => setHistory(r.payments)).catch(() => {}), []);
  useEffect(() => {
    pay.config().then(async (c) => {
      setCfg(c); loadHistory();
      const prof = await pay.profile().catch(() => null);
      if (prof?.registered) { setAddress(prof.address ?? null); setKycStatus(prof.kycStatus ?? null); if (prof.kycStatus === 'APPROVED') setStep('scan'); }
      if (resume) { const p = await pay.get(resume).catch(() => null); if (p) { setPayment(p); setStep('track'); } }
    }).catch((e) => { if (e instanceof PayError && e.status === 404) setUnavailable(true); else setError(e.message); });
  }, [resume, loadHistory]);

  // Tracking: poll the server (which reconciles against the provider and the ledger). Webhooks are never needed.
  useEffect(() => {
    if (step !== 'track' || !payment || TERMINAL.has(payment.state)) return;
    const t = setInterval(() => { pay.refresh(payment.id).then(setPayment).catch(() => {}); }, 3000); return () => clearInterval(t);
  }, [step, payment]);
  useEffect(() => { if (payment && TERMINAL.has(payment.state)) loadHistory(); }, [payment?.state, loadHistory]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e instanceof PayError && e.retryAfterSec ? `${e.message} (try again in ${e.retryAfterSec}s)` : (e as Error).message); } finally { setBusy(false); } };

  const connectWallet = () => run(async () => {
    const addr = (await checkConnected()) ?? (await connect());
    if (!/^G[A-Z2-7]{55}$/.test(addr)) throw new Error('International payments need a classic Stellar wallet (G…).');
    await ensureWalletLinked(addr); setAddress(addr);
  });
  const saveProfile = () => run(async () => { if (!address) throw new Error('Connect a wallet first'); const r = await pay.setProfile(address, kyc); setKycStatus(r.kycStatus); if (r.kycStatus === 'APPROVED') setStep('scan'); else setError('Your identity check is still processing. Try again in a moment.'); });
  const lookup = useCallback((code: string) => run(async () => { setQr(code); const d = await pay.parse(code); setQrInfo(d); if (d.fixedAmount) setAmount(String(d.fixedAmount)); setStep('amount'); }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const getQuote = () => run(async () => {
    if (!address || !qrInfo) return; const p = await pay.create({ qr, fiatAmount: Number(amount), country: qrInfo.country, payerAddress: address }); setPayment(p);
    setStep(p.state === 'awaiting_payment' ? 'review' : 'track');
  });
  const approve = () => run(async () => {
    if (!payment || !address || !canApprove) throw new Error('This quote can no longer be paid. Request a new one.');
    checkBeforeSigning(payment, address, brand.networkPassphrase, 15);           // re-verified here, independently of the server
    const signed = await signTransaction(payment.xdrToSign!); checkSigned(payment, signed, address, brand.networkPassphrase);
    const p = await pay.submit(payment.id, signed); setPayment(p); setStep('track');
  });
  const reset = () => { setPayment(null); setQr(''); setQrInfo(null); setAmount(''); setError(''); setStep('scan'); loadHistory(); };

  const corridor: Corridor | undefined = useMemo(() => cfg?.corridors.find((c) => c.country === qrInfo?.country), [cfg, qrInfo]);

  if (unavailable) return <Panel className="p-6"><p className="text-sm text-muted">International payments are not enabled for this anchor.</p></Panel>;
  if (!cfg) return <div className="grid place-items-center py-20">{error ? <Notice tone="error">{error}</Notice> : <Spinner className="h-6 w-6 text-brand" />}</div>;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div style={reveal(0)} className="flex items-start justify-between gap-3">
        <div><h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-ink"><Globe2 className="h-6 w-6 text-brand" /> Pay abroad</h1>
          <p className="mt-1 text-sm text-muted">Scan a local QR code and pay it with USDC from your wallet.</p></div>
        <Badge tone="warning">Stellar testnet · test funds only</Badge>
      </div>
      {error && <Notice tone="error">{error}</Notice>}

      {step === 'setup' && (
        <Panel className="space-y-5 p-5 sm:p-6" style={reveal(0.05)}>
          <PanelHead title="1 · Wallet and identity" />
          <div className="flex items-center justify-between rounded-xl bg-surface px-4 py-3 text-sm">
            <span className="flex items-center gap-2 text-muted"><WalletIcon className="h-4 w-4" /> {address ? <span className="font-mono text-ink" data-testid="payer">{mask(address)}</span> : 'No wallet connected'}</span>
            <Button size="sm" variant="outline" disabled={busy} onClick={connectWallet}>{address ? 'Change' : 'Connect wallet'}</Button>
          </div>
          <Notice tone="info"><b>Sandbox identity check.</b> The payment partner requires identity verification before a payment. In this test environment you enter test data below; it is sent to the partner and <b>not stored by us</b>. Use made-up details only. Production verification will use the partner&apos;s hosted check.</Notice>
          <div className="grid gap-3 sm:grid-cols-2">
            {([['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Email'], ['dateOfBirth', 'Date of birth (YYYY-MM-DD)'], ['nationalId', 'ID number (test)'], ['expiryDate', 'ID expiry (YYYY-MM-DD)'], ['addressLine1', 'Address'], ['city', 'City']] as const).map(([k, label]) => (
              <label key={k} className="text-xs font-medium text-muted">{label}<Input name={k} className="mt-1" value={kyc[k]} onChange={(e) => setKyc({ ...kyc, [k]: e.target.value })} /></label>))}
            <label className="text-xs font-medium text-muted">Nationality<select name="nationality" className="mt-1 h-12 w-full rounded-xl border border-line bg-canvas px-3 text-base" value={kyc.nationality} onChange={(e) => setKyc({ ...kyc, nationality: e.target.value, countryOfResidence: e.target.value })}>{cfg.corridors.map((c) => <option key={c.country} value={c.country}>{c.name}</option>)}</select></label>
          </div>
          <p className="text-xs text-subtle">Payments are not allowed to a QR in your own nationality&apos;s country, so choose one different from where you will pay.</p>
          <Button variant="gradient" size="block" disabled={busy || !address || kycStatus === 'PROCESSING'} onClick={saveProfile}>{busy ? <Spinner className="h-5 w-5" /> : <>Verify and continue <ArrowRight className="h-4 w-4" /></>}</Button>
        </Panel>
      )}

      {step === 'scan' && (
        <Panel className="space-y-4 p-5 sm:p-6" style={reveal(0.05)}>
          <PanelHead title="2 · Scan the QR code" meta={<span className="text-xs text-subtle">{cfg.corridors.map((c) => c.country).join(' · ')}</span>} />
          <QrScanner onCode={lookup} />
          <textarea aria-label="QR text" placeholder="…or paste the QR code text" value={qr} onChange={(e) => setQr(e.target.value)} className="h-24 w-full rounded-xl border border-line bg-canvas p-3 font-mono text-xs outline-none focus:border-brand" />
          <Button variant="gradient" size="block" disabled={busy || qr.trim().length < 10} onClick={() => lookup(qr.trim())}>{busy ? <Spinner className="h-5 w-5" /> : <><QrCode className="h-4 w-4" /> Read QR code</>}</Button>
        </Panel>
      )}

      {step === 'amount' && qrInfo && (
        <Panel className="space-y-4 p-5 sm:p-6" style={reveal(0.05)}>
          <PanelHead title="3 · Amount" meta={<button className="text-xs text-muted underline" onClick={() => setStep('scan')}>Different QR</button>} />
          <div className="rounded-xl bg-surface px-4 py-3 text-sm"><p className="font-semibold text-ink" data-testid="beneficiary">{qrInfo.beneficiary ?? 'Recipient'}</p><p className="text-muted">{[qrInfo.bank, qrInfo.accountMasked, `${corridor?.name ?? qrInfo.country} · ${qrInfo.scheme}`].filter(Boolean).join(' · ')}</p></div>
          {!qrInfo.verifiedCorridor && <Notice tone="warn">Payments to {corridor?.name} have not been tested end-to-end in this environment.</Notice>}
          <label className="block text-xs font-medium text-muted">Recipient receives ({qrInfo.currency})
            <div className="mt-2 flex items-baseline gap-2 rounded-xl border border-line bg-surface px-4 py-3 focus-within:border-brand"><input data-testid="amount" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} className="w-full bg-transparent text-3xl font-bold tracking-tight outline-none" placeholder="0" /><span className="font-semibold text-brand-700">{qrInfo.currency}</span></div></label>
          <p className="text-xs text-subtle">A binding quote opens a short payment window. You will see the exact USDC, the fees and the time left before you approve anything.</p>
          <Button variant="gradient" size="block" disabled={busy || !(Number(amount) > 0)} onClick={getQuote}>{busy ? <Spinner className="h-5 w-5" /> : <>Get quote <ArrowRight className="h-4 w-4" /></>}</Button>
        </Panel>
      )}

      {step === 'review' && payment && (
        <Panel className="space-y-4 p-5 sm:p-6" style={reveal(0.05)}>
          <PanelHead title="4 · Review and approve" />
          <div className={`flex items-center justify-between rounded-xl px-4 py-3 text-sm ${canApprove ? 'bg-[var(--color-info-bg)] text-[var(--color-info)]' : 'bg-[var(--color-danger-bg)] text-[var(--color-danger)]'}`} data-testid="window">
            <span className="flex items-center gap-2 font-semibold"><Clock className="h-4 w-4" /> {canApprove ? 'Pay within' : 'Quote expired'}</span>
            <span className="text-lg font-bold tabular-nums" data-testid="countdown">{remaining !== null ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : '—'}</span>
          </div>
          <dl className="divide-y divide-line rounded-xl border border-line text-sm">
            {[['You pay (exact)', <b key="u" data-testid="usdc" className="text-lg tabular-nums">{fmtUsdc(payment.usdcAmount)} USDC</b>],
              ['Recipient receives', money(payment.fiatAmount, payment.fiatCurrency)], ['Recipient', payment.destination.beneficiary ?? '—'],
              ['Bank / account', [payment.destination.bank, payment.destination.accountMasked].filter(Boolean).join(' · ') || '—'], ['Country', payment.destination.country],
              ['Rate', payment.exchangeRate ? `1 USDC ≈ ${Number(payment.exchangeRate).toLocaleString('en-US')} ${payment.fiatCurrency}` : '—'],
              ['Fees', payment.fees ? `Included in the USDC amount (partner fee ${payment.fees.protocolFeeUsd ?? '0'} USD, minimum ${payment.fees.minimumFeeUsd ?? '0'} USD)` : '—'],
              ['Network', 'Stellar testnet · USDC (test issuer)'], ['Pays to', <span key="d" className="font-mono text-xs">{mask(payment.terms?.depositAddress)} · memo {payment.terms?.memo}</span>]].map(([k, v], i) => (
              <div key={i} className="flex items-start justify-between gap-4 px-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="text-right text-ink">{v}</dd></div>))}
          </dl>
          {payment.fees && <p className="text-xs text-subtle">{payment.fees.note}</p>}
          <Notice tone="warn"><ShieldCheck className="mr-1 inline h-4 w-4" /> Check the recipient and amount in your wallet. If this payment fails after your wallet sends the funds, they <b>may not be recoverable</b>; we cannot promise a refund.</Notice>
          {!canApprove && <Notice tone="error">Do not pay: this quote has expired or is about to. Request a new one.</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Button variant="outline" size="block" disabled={busy} onClick={() => { setStep('amount'); setPayment(null); }}>{canApprove ? 'Cancel' : 'Get a new quote'}</Button>
            <Button variant="gradient" size="block" data-testid="approve" disabled={busy || !canApprove} onClick={approve}>{busy ? <Spinner className="h-5 w-5" /> : <>Approve in wallet</>}</Button>
          </div>
        </Panel>
      )}

      {step === 'track' && payment && (
        <Panel className="space-y-4 p-5 sm:p-6" style={reveal(0.05)}>
          <PanelHead title="Payment status" meta={<span className="font-mono text-xs text-subtle">Ref {payment.reference}</span>} />
          <div className="flex items-start gap-3" data-testid="status" data-state={payment.state}>
            {payment.state === 'completed' ? <CheckCircle2 className="mt-0.5 h-6 w-6 text-[var(--color-success)]" />
              : payment.state === 'needs_review' ? <AlertTriangle className="mt-0.5 h-6 w-6 text-[var(--color-warning)]" />
              : TERMINAL.has(payment.state) ? <XCircle className="mt-0.5 h-6 w-6 text-[var(--color-danger)]" /> : <Spinner className="mt-0.5 h-6 w-6 text-brand" />}
            <div><p className="font-semibold text-ink">{payment.message}</p><p className="mt-1 text-sm text-muted">{payment.usdcAmount} USDC → {money(payment.fiatAmount, payment.fiatCurrency)} to {payment.destination.beneficiary ?? 'the recipient'}</p></div>
          </div>
          {stage(payment.state) >= 0 && (
            <ol className="grid grid-cols-6 gap-1 text-[10px] text-subtle">{STATE_STEPS.map(([, label], i) => <li key={label} className={`rounded-lg px-1 py-2 text-center ${i <= stage(payment.state) ? 'bg-brand/10 font-semibold text-brand-700' : 'bg-surface'}`}>{label}</li>)}</ol>
          )}
          {payment.txHash && <p className="break-all font-mono text-xs text-subtle">Transaction {payment.txHash}</p>}
          {payment.fundsAtRisk && <Notice tone="error"><b>Funds sent, transfer not completed.</b> Funds sent incorrectly may not be recoverable. Contact support and quote reference <b>{payment.reference}</b>; we cannot promise a refund.</Notice>}
          {TERMINAL.has(payment.state) && <Button variant="outline" size="block" onClick={reset}>Make another payment</Button>}
        </Panel>
      )}

      {history.length > 0 && step !== 'track' && (
        <Panel className="p-5" style={reveal(0.1)}>
          <PanelHead title="Recent payments" />
          <ul className="divide-y divide-line text-sm">{history.slice(0, 6).map((h) => (
            <li key={h.id}><button className="flex w-full items-center justify-between py-2.5 text-left" onClick={() => { setPayment(h); setStep(h.state === 'awaiting_payment' && h.canPay ? 'review' : 'track'); }}>
              <span>{money(h.fiatAmount, h.fiatCurrency)} · <span className="text-muted">{h.destination.beneficiary ?? h.destination.country}</span></span><Badge tone={h.state === 'completed' ? 'success' : h.state === 'needs_review' ? 'warning' : TERMINAL.has(h.state) ? 'danger' : 'info'}>{h.state.replace(/_/g, ' ')}</Badge></button></li>))}</ul>
        </Panel>
      )}
    </div>
  );
}
