'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useBrand } from '@/components/brand-context';
import { useCustomer } from '@/components/customer-context';
import { Button, Notice } from '@/components/ui';
import { Receipt, Row, Rows, Technical, TransferRows, TransferStatus } from '@/components/receipt';
import { TransferEditor, TransferSteps } from '@/components/transfer-editor';
import { getQuote, startSell, myTransaction, confirmWithdrawal, sendWithdrawal, type CustomerTx, type LockedWithdrawal } from '@/lib/anchor';
import { ensureWalletLinked } from '@/lib/link-wallet';
import { settler, type SettlementSession } from '@/lib/settlement';
import { inr } from '@/lib/format';

type Step = 'amount' | 'confirm' | 'send' | 'processing' | 'done' | 'error';

export default function SellPage() {
  const brand = useBrand();
  const { customer } = useCustomer();
  const router = useRouter();
  const [step, setStep] = useState<Step>('amount');
  const [amount, setAmount] = useState('');
  const [quoteFailed, setQuoteFailed] = useState(false);
  const [quote, setQuote] = useState<{ inrAmount: string; inrPerUnit: string; source: string } | null>(null);
  const [limits, setLimits] = useState<{ min: number | null; max: number | null }>({ min: null, max: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [session, setSession] = useState<SettlementSession | null>(null);
  const [txId, setTxId] = useState<string | null>(null);
  const [tx, setTx] = useState<CustomerTx | null>(null);
  const [locked, setLocked] = useState<LockedWithdrawal | null>(null);   // set ONLY by the explicit confirm click
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const verified = customer?.kycStatus === 'approved';

  // Load min/max once so we validate as the user types (before any handoff).
  useEffect(() => {
    getQuote(1, 'sell')
      .then((q) => setLimits({ min: q.minAmount ?? null, max: q.maxAmount ?? null }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const n = Number(amount);
    setQuote(null);
    setQuoteFailed(false);
    if (!Number.isFinite(n) || n <= 0) return;
    let alive = true;
    const t = setTimeout(async () => {
      try { const q = await getQuote(n, 'sell'); if (!Number.isFinite(Number(q.inrAmount)) || !Number.isFinite(Number(q.inrPerUnit)) || !q.inrAmount || !(Number(q.inrAmount) > 0) || !(Number(q.inrPerUnit) > 0)) throw new Error('Invalid quote');
        if (alive) setQuote({ inrAmount: q.inrAmount, inrPerUnit: q.inrPerUnit, source: q.source }); }
      catch { if (alive) setQuoteFailed(true); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [amount]);

  const nAmount = Number(amount);
  // Limits are counted in the asset (USDC), not rupees; show the rupee value so nobody reads 200 USDC as Rs 200.
  const approxInr = (n: number) => { const r = Number(quote?.inrPerUnit); return Number.isFinite(r) && r > 0 ? ` (about ₹${Math.round(n * r).toLocaleString('en-IN')})` : ''; };
  const limitError =
    limits.min != null && nAmount > 0 && nAmount < limits.min
      ? `Minimum is ${limits.min} ${brand.assetCode}${approxInr(limits.min)}`
      : limits.max != null && nAmount > limits.max
        ? `Maximum is ${limits.max} ${brand.assetCode}${approxInr(limits.max)}`
        : '';

  useEffect(() => {
    if (step !== 'processing' || !txId || !session) return;
    poll.current = setInterval(async () => {
      // Customer-session poll (cookie-auth) — SEP-10 /sep/tx/:id 404s for the native app.
      const t = await myTransaction(txId).catch(() => null);
      if (!t) return; setTx(t);
      if (t.phase === 'completed') setStep('done');
      else if (t.phase === 'failed' || t.phase === 'refunded') { setStep('error'); setError('This transaction didn’t complete.'); }
    }, 3000);
    return () => { if (poll.current) clearInterval(poll.current); };
  }, [step, txId, session]);

  async function confirmAndAuthorize() {
    setBusy(true); setError('');
    try {
      const addr = (await settler.available()) ?? (await settler.connect());
      // Link this wallet to the central customer (proven ownership) so KYC (verified once) is
      // reused and this sell shows in the customer's history. Best-effort — a decline won't
      // block the sell.
      await ensureWalletLinked(addr).catch(() => {});
      const s = await settler.authorize(addr); setSession(s);
      const { id } = await startSell(s, Number(amount).toFixed(2), brand.assetCode);
      setTxId(id); setStep('send');
    } catch (e) { setError(e instanceof Error ? 'Could not start your sell. Please try again.' : 'Error'); }
    finally { setBusy(false); }
  }

  // Step 1 (explicit): lock the rate. Nothing is locked, and no payment details are shown, until this is clicked.
  async function doLock() {
    if (!txId) return;
    setBusy(true); setError('');
    try { setLocked(await confirmWithdrawal(txId)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not lock the rate. Nothing was sent.'); }
    finally { setBusy(false); }
  }

  // Step 2: native "click to send" of EXACTLY the locked amount, signed in the customer's wallet; then live tracking.
  async function doSend() {
    if (!locked || !session) return;
    setBusy(true); setError('');
    try {
      await sendWithdrawal(session.walletAddress, locked.treasury, locked.quote.amountUsdc, locked.memo);
      setStep('processing');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send. Please try again.');
    } finally { setBusy(false); }
  }

  const simulated = brand.network === 'testnet';
  const pending: CustomerTx = tx ?? {
    id: txId ?? '', kind: 'sell', phase: 'processing', assetAmount: amount, inrAmount: locked?.quote.amountInr ?? quote?.inrAmount ?? null,
    createdAt: null, completedAt: null, reference: txId?.slice(0, 8).toUpperCase() ?? null, rawStatus: '', stellarId: null, destination: null,
  };
  const problem = error && <Notice tone="danger">{error}</Notice>;

  return (
    <div>
      <div className="page-head"><h1>Sell {brand.assetCode}</h1>
        {step === 'amount' && <Link className="arrow-link" href="/buy">Buy instead <ArrowRight size={15} /></Link>}
      </div>
      <TransferSteps buying={false} step={step} />
      {!verified && step === 'amount' && (
        <Notice tone="warning" className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <span>Verify your identity before you sell. You can still check a price now.</span>
          <Link className="arrow-link !text-warning" href="/verify">Verify identity <ArrowRight size={15} /></Link>
        </Notice>
      )}

      {step === 'amount' && (
        <TransferEditor buying={false} amount={amount} quote={quote} busy={busy}
          change={value => { setQuote(null); setAmount(value); }}
          limits={limits} limitError={limitError} failed={quoteFailed} review={() => setStep('confirm')}>
          {problem && <div className="mb-4">{problem}</div>}
        </TransferEditor>
      )}

      {step === 'confirm' && (
        <div className="slip space-y-5">
          <Receipt>
            <div className="receipt-head"><h2>Check your sale</h2></div>
            <Pair left={['You send', `${amount} ${brand.assetCode}`]} right={['You receive about', inr(quote?.inrAmount)]} />
            <Rows>
              <Row label="Indicative rate">{inr(quote?.inrPerUnit)} / {brand.assetCode}</Row>
              <Row label="Paid to">{simulated ? 'Simulated bank payout' : 'Your bank account'}</Row>
              <Row label="Fees">Shown when you lock the rate</Row>
            </Rows>
            <p className="receipt-note">Your wallet will ask you to sign. That proves the wallet is yours; nothing leaves it yet. You lock the rate and send on the next step.</p>
          </Receipt>
          {problem}
          <Button size="block" busy={busy} onClick={confirmAndAuthorize}>{busy ? 'Waiting for your wallet' : 'Confirm with my wallet'}</Button>
          <Button variant="ghost" size="block" onClick={() => setStep('amount')}><ArrowLeft size={16} /> Change amount</Button>
        </div>
      )}

      {step === 'send' && (
        <div className="slip space-y-5">
          {!locked ? <>
            <Receipt>
              <div className="receipt-head"><h2>Lock your rate</h2></div>
              <p className="receipt-note !border-0 !pt-1">You will receive about {inr(quote?.inrAmount)}. Locking fixes the rate for 15 minutes and shows exactly what to send. Nothing is sent until you approve it in your wallet.</p>
            </Receipt>
            {problem}
            <Button size="block" busy={busy} onClick={doLock}>{busy ? 'Locking the rate' : 'Lock this rate'}</Button>
          </> : <>
            <Receipt>
              <div className="receipt-head"><h2>Send {locked.quote.amountUsdc} {brand.assetCode}</h2></div>
              <Pair left={['You send', `${locked.quote.amountUsdc} ${brand.assetCode}`]} right={['You receive', inr(locked.quote.amountInr)]} />
              <Rows>
                <Row label="Locked rate">1 {brand.assetCode} = {inr(locked.quote.inrPerUsdc)}</Row>
                <Row label="Fees">{inr(locked.quote.feeInr)}</Row>
                <Row label="Valid until">{new Date(locked.quote.expiresAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</Row>
                <Row label="Send to" mono copy={locked.treasury}>{locked.treasury}</Row>
                <Row label="Memo" mono copy={String(locked.memo)}>{String(locked.memo)}</Row>
              </Rows>
              <p className="receipt-note">Send exactly this amount before the rate expires. A different amount or a late payment is held for manual review.</p>
            </Receipt>
            {problem}
            <Button size="block" busy={busy} onClick={doSend}>{busy ? 'Waiting for your wallet' : `Send ${locked.quote.amountUsdc} ${brand.assetCode}`}</Button>
          </>}
          <Button variant="ghost" size="block" onClick={() => { setStep('confirm'); setError(''); }}><ArrowLeft size={16} /> Back to review</Button>
        </div>
      )}

      {(step === 'processing' || step === 'done' || step === 'error') && (
        <div className="slip space-y-5">
          <Receipt>
            <TransferStatus tx={{ ...pending, phase: step === 'done' ? 'completed' : step === 'error' ? tx?.phase ?? 'failed' : pending.phase }} asset={brand.assetCode} simulated={simulated} />
            <TransferRows tx={pending} asset={brand.assetCode} fiatLabel={step === 'done' ? (simulated ? 'Simulated payout' : 'Paid to your bank') : 'Payout'} />
            {tx && <Technical tx={tx} />}
          </Receipt>
          {step === 'done' && <Button size="block" onClick={() => router.push('/home')}>Done</Button>}
          {step === 'error' && <>
            <Button size="block" onClick={() => { setStep('amount'); setError(''); setTx(null); }}>Start again</Button>
            <Link href="/support" className="block text-center text-sm"><span className="link">Get help with this transfer</span></Link>
          </>}
        </div>
      )}
    </div>
  );
}

function Pair({ left, right }: { left: [string, string]; right: [string, string] }) {
  return <div className="receipt-total"><div><span>{left[0]}</span><strong>{left[1]}</strong></div><div><span>{right[0]}</span><strong>{right[1]}</strong></div></div>;
}
