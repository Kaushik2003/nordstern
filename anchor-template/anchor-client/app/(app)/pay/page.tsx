'use client';

import { QrReader } from '@/components/qr-reader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, Notice, Skeleton } from '@/components/ui';
import { StepBar } from '@/components/transfer-editor';
import { Progress, Receipt, Row, Rows, SlipNote } from '@/components/receipt';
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
const STATE_LABEL: Record<string, string> = { completed: 'Delivered', needs_review: 'Needs review', awaiting_payment: 'Awaiting approval', failed_unpaid: 'Failed, not charged', expired_unpaid: 'Expired, not charged', rejected: 'Rejected', resolved: 'Resolved' };
const stateLabel = (s: string) => STATE_LABEL[s] ?? 'In progress';
const stateTone = (s: string) => (s === 'completed' ? 'success' as const : s === 'needs_review' ? 'warning' as const : s === 'resolved' || s === 'expired_unpaid' ? 'neutral' as const : TERMINAL.has(s) ? 'danger' as const : 'info' as const);
const money = (n: string, cur: string) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur}`;

/** Counts down to the provider's expiry from the server-reported remaining seconds (monotonic: immune to a wrong device clock). */
function useCountdown(p: PaymentView | null) {
  const base = useRef<{ at: number; sec: number } | null>(null); const [, tick] = useState(0);
  useEffect(() => { base.current = p?.remainingSec != null ? { at: performance.now(), sec: p.remainingSec } : null; tick((n) => n + 1); }, [p?.id, p?.remainingSec, p?.state]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t); }, []);
  return base.current ? Math.max(0, Math.floor(base.current.sec - (performance.now() - base.current.at) / 1000)) : null;
}

const STATE_STEPS = [['claimed', 'Quote locked'], ['awaiting_payment', 'Approve in wallet'], ['submitted', 'Sent on Stellar'], ['onchain_confirmed', 'Confirmed on-chain'], ['processing', 'Delivering'], ['completed', 'Delivered']] as const;
const ORDER = ['order_requested', 'order_unknown', 'awaiting_payment', 'submitting', 'submitted', 'submit_unknown', 'onchain_confirmed', 'verifying', 'processing', 'completed'];
const stage = (s: string) => ({ order_requested: 0, order_unknown: 0, awaiting_payment: 1, submitting: 2, submitted: 2, submit_unknown: 2, onchain_confirmed: 3, verifying: 3, processing: 4, completed: 5 } as Record<string, number>)[s] ?? -1;

/** How sure we are that the USDC left the wallet: 1 confirmed on the ledger, 0.5 submitted, 0 not sent. */
const sent = (p: PaymentView) => (p.fundsAtRisk || stage(p.state) >= 3 ? 1 : stage(p.state) === 2 ? 0.5 : 0);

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
  const lookup = useCallback((code: string) => run(async () => { setQr(code); const d = await pay.parse(code); setQrInfo(d); setAmount(d.fixedAmount ? String(d.fixedAmount) : ''); setStep('amount'); }), []); // eslint-disable-line react-hooks/exhaustive-deps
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

  if (unavailable) return <><div className="page-head"><h1>Pay abroad</h1></div><EmptyState title="Not available here" desc={`${brand.name} has not turned on payments to merchants abroad.`} /></>;
  if (!cfg) return <><div className="page-head"><h1>Pay abroad</h1></div>{error ? <Notice tone="danger">{error}</Notice> : <Skeleton className="h-80 w-full" />}</>;

  const set = (k: keyof KycForm) => (e: React.ChangeEvent<HTMLInputElement>) => setKyc({ ...kyc, [k]: e.target.value });

  return (
    <div className="payments">
      <div className="page-head">
        <div><h1>Pay abroad</h1><p>Scan a local merchant’s QR code and pay in USDC from your Stellar wallet. The merchant receives their own currency.</p></div>
      </div>
      <StepBar label="Payment progress" steps={['Wallet', 'Scan', 'Amount', 'Review', 'Status']} current={['setup', 'scan', 'amount', 'review', 'track'].indexOf(step)} />
      {error && <Notice tone="danger" className="mb-6">{error}</Notice>}

      {step === 'setup' && (
        <div className="pay-col space-y-8">
          <section>
            <h2>Connect the wallet you will pay from</h2>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-canvas px-4 py-3">
              {address ? <span className="font-mono text-sm" data-testid="payer">{mask(address)}</span> : <span className="text-[15px] text-muted">No wallet connected</span>}
              <Button size="sm" variant="outline" busy={busy} onClick={connectWallet}>{address ? 'Change wallet' : 'Connect wallet'}</Button>
            </div>
          </section>
          <section>
            <h2>Enter test identity details</h2>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">The payment partner checks identity before a payment. This is their sandbox, so <b className="font-semibold text-ink">use made-up details only</b>. They go to the partner and we do not store them.</p>
            <div className="mt-5 grid gap-x-4 gap-y-5 sm:grid-cols-2">
              <Field label="First name"><Input name="firstName" value={kyc.firstName} onChange={set('firstName')} /></Field>
              <Field label="Last name"><Input name="lastName" value={kyc.lastName} onChange={set('lastName')} /></Field>
              <Field label="Email" className="sm:col-span-2"><Input name="email" type="email" value={kyc.email} onChange={set('email')} placeholder="test@example.com" /></Field>
              <Field label="Date of birth"><Input name="dateOfBirth" type="date" value={kyc.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
              <Field label="Nationality">
                <select name="nationality" className="field" value={kyc.nationality} onChange={(e) => setKyc({ ...kyc, nationality: e.target.value, countryOfResidence: e.target.value })}>{cfg.corridors.map((c) => <option key={c.country} value={c.country}>{c.name}</option>)}</select>
              </Field>
              <Field label="Test ID number"><Input name="nationalId" value={kyc.nationalId} onChange={set('nationalId')} /></Field>
              <Field label="ID expiry date"><Input name="expiryDate" type="date" value={kyc.expiryDate} onChange={set('expiryDate')} /></Field>
              <Field label="Address"><Input name="addressLine1" value={kyc.addressLine1} onChange={set('addressLine1')} /></Field>
              <Field label="City"><Input name="city" value={kyc.city} onChange={set('city')} /></Field>
            </div>
            <p className="mt-4 text-sm text-muted">The sandbox rejects a QR code from the same country as the test nationality.</p>
          </section>
          <div>
            <Button size="block" busy={busy} disabled={!address || kycStatus === 'PROCESSING'} onClick={saveProfile}>Verify and continue</Button>
            {!address && <p className="mt-3 text-sm text-muted">Connect a wallet to continue.</p>}
          </div>
        </div>
      )}

      {step === 'scan' && <>
        <QrReader value={qr} onChange={setQr} onCode={lookup} busy={busy} />
        <p className="mt-6 text-sm text-muted">Works with {cfg.corridors.map((c) => `${c.scheme} (${c.name})`).join(', ')}.</p>
      </>}

      {step === 'amount' && qrInfo && (
        <div className="slip space-y-5">
          <Receipt>
            <div className="receipt-head flex items-start justify-between gap-4">
              <div><p className="text-sm text-muted">You are paying</p><h2 className="!mt-0.5 !text-xl" data-testid="beneficiary">{qrInfo.beneficiary ?? 'Recipient'}</h2></div>
              <button className="link whitespace-nowrap text-sm" onClick={() => setStep('scan')}>Scan another</button>
            </div>
            <div className="pt-4"><Rows>
              {(qrInfo.bank || qrInfo.accountMasked) && <Row label="Account">{[qrInfo.bank, qrInfo.accountMasked].filter(Boolean).join(' ')}</Row>}
              <Row label="Country">{corridor?.name ?? qrInfo.country}</Row>
              <Row label="QR type">{qrInfo.scheme}</Row>
            </Rows></div>
          </Receipt>
          {!qrInfo.verifiedCorridor && <Notice tone="warning">Payments to {corridor?.name ?? 'this country'} have not been tested end to end in this environment.</Notice>}
          <div className="money-field">
            <label htmlFor="pay-amount">Recipient receives</label>
            <div><input id="pay-amount" data-testid="amount" readOnly={!!qrInfo.fixedAmount} inputMode="decimal" autoFocus={!qrInfo.fixedAmount} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" /><b>{qrInfo.currency}</b></div>
          </div>
          <p className="text-sm leading-relaxed text-muted">{qrInfo.fixedAmount ? 'The merchant set this amount in the code. ' : ''}Next you see the exact USDC, the fees and the time left to pay.</p>
          <Button size="block" busy={busy} disabled={!(Number(amount) > 0)} onClick={getQuote}>Get a quote <ArrowRight size={16} /></Button>
        </div>
      )}

      {step === 'review' && payment && (
        <div className="slip space-y-5">
          <Receipt>
            <div className="countdown" data-testid="window" data-expired={!canApprove || undefined}>
              <span>{canApprove ? 'Approve within' : 'Quote expired'}</span>
              <output data-testid="countdown">{remaining !== null ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : '—'}</output>
            </div>
            <div className="receipt-head"><h2>Check this payment</h2></div>
            <div className="receipt-total flex-wrap">
              <div><span>You pay exactly</span><strong><span className="!text-[length:inherit] !text-ink" data-testid="usdc">{fmtUsdc(payment.usdcAmount)}</span> USDC</strong></div>
              <div><span>Recipient receives</span><strong>{money(payment.fiatAmount, payment.fiatCurrency)}</strong></div>
            </div>
            <Rows>
              <Row label="Recipient">{payment.destination.beneficiary ?? '—'}</Row>
              <Row label="Account">{[payment.destination.bank, payment.destination.accountMasked].filter(Boolean).join(' ') || '—'}</Row>
              <Row label="Country">{cfg.corridors.find((c) => c.country === payment.destination.country)?.name ?? payment.destination.country}</Row>
              <Row label="Rate">{payment.exchangeRate ? `1 USDC ≈ ${Number(payment.exchangeRate).toLocaleString('en-US')} ${payment.fiatCurrency}` : '—'}</Row>
              <Row label="Fees">{payment.fees ? 'Included in the USDC total' : 'Not listed in this quote'}</Row>
              {payment.fees?.protocolFeeUsd != null && <Row label="Partner fee">{payment.fees.protocolFeeUsd} USD</Row>}
              {payment.fees?.minimumFeeUsd != null && <Row label="Minimum fee">{payment.fees.minimumFeeUsd} USD</Row>}
              <Row label="Network">Stellar testnet, test USDC</Row>
              <Row label="Pays to" mono>{mask(payment.terms?.depositAddress)}</Row>
              <Row label="Memo" mono>{payment.terms?.memo}</Row>
            </Rows>
            {payment.fees?.note && <p className="receipt-note">{payment.fees.note}</p>}
          </Receipt>
          {canApprove
            ? <Notice tone="warning">Check the recipient and amount again in your wallet. If the payment fails after your wallet sends the funds, they <b>may not be recoverable</b>. We cannot promise a refund.</Notice>
            : <Notice tone="danger">Do not pay. This quote has expired or is about to. Ask for a new one.</Notice>}
          <Button size="block" data-testid="approve" busy={busy} disabled={!canApprove} onClick={approve}>{busy ? 'Waiting for your wallet' : 'Approve in my wallet'}</Button>
          <Button variant={canApprove ? 'ghost' : 'outline'} size="block" disabled={busy} onClick={() => { setStep(qrInfo ? 'amount' : 'scan'); setPayment(null); }}>{canApprove ? 'Cancel' : 'Get a new quote'}</Button>
        </div>
      )}

      {step === 'track' && payment && (
        <div className="slip space-y-5">
          <Receipt>
            <SlipNote order="stellar-first"
              left={{ amount: <>{fmtUsdc(payment.usdcAmount)} USDC</>, state: sent(payment) === 1 ? 'Left your wallet' : sent(payment) ? 'Checking' : 'Not sent' }}
              right={{ amount: money(payment.fiatAmount, payment.fiatCurrency), state: payment.state === 'completed' ? 'Delivered' : 'Not delivered yet' }} />
            <div className="px-5 py-6 sm:px-7" data-testid="status" data-state={payment.state} aria-live="polite">
              <Badge tone={stateTone(payment.state)}>{stateLabel(payment.state)}</Badge>
              <h1 className="!mt-3 !text-2xl">{money(payment.fiatAmount, payment.fiatCurrency)} to {payment.destination.beneficiary ?? 'the recipient'}</h1>
              {payment.message && <p className="mt-2 text-[15px] leading-relaxed text-muted">{payment.message}</p>}
              {stage(payment.state) >= 0 && payment.state !== 'completed' && <Progress steps={STATE_STEPS.map(([, label]) => label)} current={stage(payment.state)} />}
            </div>
            <Rows>
              <Row label="You paid" strong>{fmtUsdc(payment.usdcAmount)} USDC</Row>
              <Row label="Reference" mono copy={payment.reference}>{payment.reference}</Row>
              {payment.txHash && <Row label="Stellar transaction" mono copy={payment.txHash}>{payment.txHash}</Row>}
            </Rows>
          </Receipt>
          {payment.fundsAtRisk && <Notice tone="danger"><b>The funds were sent, but the transfer did not complete.</b> They may not be recoverable, and we cannot promise a refund. Contact support and quote <b>{payment.reference}</b>.</Notice>}
          {TERMINAL.has(payment.state) && <Button variant="outline" size="block" onClick={reset}>Make another payment</Button>}
        </div>
      )}

      {history.length > 0 && (step === 'scan' || step === 'setup') && (
        <section className={`mt-12 ${step === 'setup' ? 'pay-col' : ''}`}>
          <div className="section-head"><h2>Recent payments</h2></div>
          <ul className="rows">{history.slice(0, 6).map((h) => (
            <li key={h.id}><button className="row-link !grid-cols-[minmax(0,1fr)_auto]" disabled={busy} onClick={() => run(async () => {
              const fresh = await pay.get(h.id);
              setPayment(fresh);
              setStep(fresh.state === 'awaiting_payment' && fresh.canPay ? 'review' : 'track');
            })}>
              <span><b>{h.destination.beneficiary ?? h.destination.country}</b><small>{money(h.fiatAmount, h.fiatCurrency)} · {h.reference}</small></span>
              <Badge tone={stateTone(h.state)}>{stateLabel(h.state)}</Badge>
            </button></li>))}</ul>
        </section>
      )}
    </div>
  );
}
