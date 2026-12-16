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
import { getQuote, startBuy, myTransaction, type CustomerTx } from '@/lib/anchor';
import { ensureWalletLinked } from '@/lib/link-wallet';
import { passkeySettler, settler, type SettlementSession } from '@/lib/settlement';
import { ensureContractWalletLinked, isContractAddress, passkeyAvailable } from '@/lib/passkey';
import { inr } from '@/lib/format';
import { getAccount, friendbot, buildTrustlineXdr, submitXdr } from '@/lib/api';
import { signTransaction } from '@/lib/wallet';

type Step = 'amount' | 'confirm' | 'pay' | 'processing' | 'done' | 'error';

export default function BuyPage() {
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
  const [payUrl, setPayUrl] = useState<string | null>(null);
  const [tx, setTx] = useState<CustomerTx | null>(null);
  const [addingTrustline, setAddingTrustline] = useState(false);
  // Whether the connected wallet is missing this asset's trustline. Tracked explicitly
  // (not by string-matching `error`) because friendly() rewrites the message and drops the
  // word "trustline", which would hide the "Enable {asset}" button.
  const [needsTrustline, setNeedsTrustline] = useState(false);
  const [usePasskey, setUsePasskey] = useState(false);   // smart-wallet option (testnet only; deposits only)
  // The anchor's official asset issuer — shown so the customer trusts the RIGHT asset (a
  // same-code trustline to another issuer is common on testnet and silently breaks delivery).
  const [assetIssuer, setAssetIssuer] = useState<string | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const verified = customer?.kycStatus === 'approved';

  // Load the anchor's min/max once so we can validate as the user types (before any handoff).
  useEffect(() => {
    getQuote(1, 'buy')
      .then((q) => {
        setLimits({ min: q.minAmount ?? null, max: q.maxAmount ?? null });
        if (q.assetIssuer) setAssetIssuer(q.assetIssuer);
      })
      .catch(() => {});
  }, []);

  // Live quote as the amount changes.
  useEffect(() => {
    const n = Number(amount);
    setQuote(null);
    setQuoteFailed(false);
    if (!Number.isFinite(n) || n <= 0) return;
    let alive = true;
    const t = setTimeout(async () => {
      try { const q = await getQuote(n, 'buy'); if (!Number.isFinite(Number(q.inrAmount)) || !Number.isFinite(Number(q.inrPerUnit)) || !q.inrAmount || !(Number(q.inrAmount) > 0) || !(Number(q.inrPerUnit) > 0)) throw new Error('Invalid quote');
        if (alive) setQuote({ inrAmount: q.inrAmount, inrPerUnit: q.inrPerUnit, source: q.source }); }
      catch { if (alive) setQuoteFailed(true); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [amount]);

  // Validate the amount against the anchor's operational bounds, live.
  const nAmount = Number(amount);
  // Limits are counted in the asset (USDC), not rupees; show the rupee value so nobody reads 200 USDC as Rs 200.
  const approxInr = (n: number) => { const r = Number(quote?.inrPerUnit); return Number.isFinite(r) && r > 0 ? ` (about ₹${Math.round(n * r).toLocaleString('en-IN')})` : ''; };
  const limitError =
    limits.min != null && nAmount > 0 && nAmount < limits.min
      ? `Minimum is ${limits.min} ${brand.assetCode}${approxInr(limits.min)}`
      : limits.max != null && nAmount > limits.max
        ? `Maximum is ${limits.max} ${brand.assetCode}${approxInr(limits.max)}`
        : '';

  // Poll transaction status during processing.
  useEffect(() => {
    if (step !== 'processing' || !txId || !session) return;
    poll.current = setInterval(async () => {
      // Poll the customer-session endpoint (cookie-auth, scoped to linked wallets) — the
      // SEP-10 /sep/tx/:id path 404s for the native app, leaving this screen spinning after
      // a completed deposit. myTransaction() sees the completed tx and phase flips to done.
      const t = await myTransaction(txId).catch(() => null);
      if (!t) return;
      setTx(t);
      if (t.phase === 'completed') { setStep('done'); }
      else if (t.phase === 'failed' || t.phase === 'refunded') { setStep('error'); setError('This transaction didn’t complete. No money was taken if you weren’t charged.'); }
    }, 3000);
    return () => { if (poll.current) clearInterval(poll.current); };
  }, [step, txId, session]);

  async function addTrustline() {
    setAddingTrustline(true);
    setError('');
    try {
      const addr = (await settler.available()) ?? (await settler.connect());

      const balances = await getAccount(addr);
      if (balances.error === 'Account not found' || balances.xlm === null) {
        if (brand.network === 'mainnet') {
          throw new Error('Your Stellar account must be funded with some XLM first before enabling this asset.');
        } else {
          await friendbot(addr);
          await new Promise((resolve) => setTimeout(resolve, 2500));
        }
      }

      const xdr = await buildTrustlineXdr(addr);
      const signed = await signTransaction(xdr);
      await submitXdr(signed);
      setError('');
      setNeedsTrustline(false);
      // Continue automatically
      await confirmAndAuthorize();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not enable asset');
    } finally {
      setAddingTrustline(false);
    }
  }

  async function confirmAndAuthorize() {
    setBusy(true); setError('');
    try {
      // Connect a wallet if needed, then the "secure confirmation" (wallet signs).
      const active = usePasskey ? passkeySettler : settler;
      const addr = (await active.available()) ?? (await active.connect());

      // A passkey smart wallet (C…) holds the asset as a contract balance: no account funding, no trustline, no classic-wallet link.
      if (isContractAddress(addr)) {
        setNeedsTrustline(false);
        const sp = await passkeySettler.authorize(addr);                   // SEP-45 + the passkey prompt
        // Prove the wallet to the customer profile (network-verified passkey authorisation) so this deposit shows in "my transactions".
        // Best-effort like classic linking: a decline never blocks the payment, it only leaves the history unscoped.
        await ensureContractWalletLinked(addr).catch(() => {});
        setSession(sp);
        const { id, paymentUrl } = await startBuy(sp, Number(amount).toFixed(2), brand.assetCode);
        setTxId(id); setPayUrl(paymentUrl); setStep('pay');
        return;
      }

      // Verify trustline is established
      const balances = await getAccount(addr);
      if (balances.error === 'Account not found' || balances.xlm === null) {
        if (brand.network === 'mainnet') {
          throw new Error('Your Stellar account must be funded with some XLM first before enabling this asset.');
        } else {
          await friendbot(addr);
          await new Promise((resolve) => setTimeout(resolve, 2500));
        }
      }

      const freshBalances = await getAccount(addr);
      if (freshBalances.anch === null) {
        throw new Error('trustline not found — please enable this asset in your wallet first.');
      }
      setNeedsTrustline(false);

      // Link this wallet to the central customer profile so a KYC done once is reused
      // across anchors AND the customer's history is scoped to it. Proven ownership only
      // (one extra signature the first time per wallet). Best-effort: a decline never blocks
      // the buy — the payment proceeds; only the central link is skipped.
      await ensureWalletLinked(addr).catch(() => {});
      const s = await settler.authorize(addr);
      setSession(s);
      const { id, paymentUrl } = await startBuy(s, Number(amount).toFixed(2), brand.assetCode);
      setTxId(id); setPayUrl(paymentUrl); setStep('pay');
    } catch (e) {
      const raw = e instanceof Error ? e.message : '';
      // Gate the "Enable {asset}" button on the RAW error, before friendly() rewrites it.
      setNeedsTrustline(/trustline|op_no_trust/i.test(raw));
      setError(e instanceof Error ? friendly(e.message) : 'Could not start your buy');
    } finally { setBusy(false); }
  }

  const pending: CustomerTx = tx ?? {
    id: txId ?? '', kind: 'buy', phase: 'awaiting_payment', assetAmount: amount, inrAmount: quote?.inrAmount ?? null,
    createdAt: null, completedAt: null, reference: txId?.slice(0, 8).toUpperCase() ?? null, rawStatus: '', stellarId: null, destination: null,
  };

  const problem = error && (
    <div className="space-y-3">
      <Notice tone="danger">{error}</Notice>
      {needsTrustline && <>
        <Button type="button" size="block" variant="outline" busy={addingTrustline} onClick={addTrustline}>{addingTrustline ? 'Waiting for your wallet' : `Enable ${brand.assetCode} in my wallet`}</Button>
        {assetIssuer && <p className="break-all text-[13px] text-muted">Official {brand.assetCode} issuer: <span className="font-mono">{assetIssuer.slice(0, 6)}…{assetIssuer.slice(-6)}</span></p>}
      </>}
    </div>
  );

  return (
    <div>
      <div className="page-head"><h1>Buy {brand.assetCode}</h1>
        {step === 'amount' && <Link className="arrow-link" href="/sell">Sell instead <ArrowRight size={15} /></Link>}
      </div>
      <TransferSteps buying step={step} />
      {!verified && step === 'amount' && (
        <Notice tone="warning" className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <span>Verify your identity before you buy. You can still check a price now.</span>
          <Link className="arrow-link !text-warning" href="/verify">Verify identity <ArrowRight size={15} /></Link>
        </Notice>
      )}

      {step === 'amount' && (
        <TransferEditor buying amount={amount} quote={quote} busy={busy}
          change={value => { setQuote(null); setAmount(value); }}
          limits={limits} limitError={limitError} failed={quoteFailed} review={() => setStep('confirm')}>
          {problem && <div className="mb-4">{problem}</div>}
        </TransferEditor>
      )}

      {step === 'confirm' && (
        <div className="slip space-y-5">
          <Receipt>
            <div className="receipt-head"><h2>Check your purchase</h2></div>
            <Pair left={['You pay', inr(quote?.inrAmount)]} right={['You receive', `${amount} ${brand.assetCode}`]} />
            <Rows>
              <Row label="Indicative rate">{inr(quote?.inrPerUnit)} / {brand.assetCode}</Row>
              <Row label="Deliver to">{usePasskey ? 'Passkey wallet' : 'Your Stellar wallet'}</Row>
              <Row label="Fees">Not listed in this estimate</Row>
            </Rows>
            <p className="receipt-note">Your wallet will ask you to sign. That proves the wallet is yours; it does not move any money. You pay on the next step.</p>
          </Receipt>
          {problem}
          <Button size="block" busy={busy} onClick={confirmAndAuthorize}>{busy ? 'Waiting for your wallet' : 'Confirm with my wallet'}</Button>
          {passkeyAvailable() && (
            <p className="text-center text-sm leading-relaxed text-muted">
              {usePasskey
                ? <>A passkey wallet needs no browser extension, but you need a regular wallet to sell later. <button type="button" className="link" onClick={() => setUsePasskey(false)}>Use a regular wallet</button></>
                : <button type="button" className="link" onClick={() => setUsePasskey(true)}>Receive to a passkey wallet instead (testnet)</button>}
            </p>
          )}
          <Back onClick={() => setStep('amount')} />
          <details className="plain-details"><summary>What happens when you confirm</summary>
            <ol className="list-decimal space-y-3 pl-5 text-[15px] leading-relaxed text-muted marker:font-semibold marker:text-ink">
              <li><b className="font-semibold text-ink">Prove your wallet.</b> You sign a one-time challenge (SEP-10), so we know the wallet is yours.</li>
              <li><b className="font-semibold text-ink">Pay {inr(quote?.inrAmount)}.</b> A payment window opens for UPI or card (SEP-24). We confirm the payment before we release anything.</li>
              <li><b className="font-semibold text-ink">Receive {amount} {brand.assetCode}.</b> We send it to your wallet on Stellar, where anyone can check it.</li>
            </ol>
          </details>
        </div>
      )}

      {step === 'pay' && payUrl && (
        <div className="slip space-y-5">
          <Receipt>
            <div className="receipt-head"><h2>Pay {inr(quote?.inrAmount)}</h2></div>
            <p className="receipt-note !border-0 !pt-1">A payment window opens for UPI or card. When the payment is confirmed we send {amount} {brand.assetCode} to your wallet.{brand.network === 'testnet' && ' This is a test payment; no real money is charged.'}</p>
            <Rows><Row label="Reference" mono copy={txId?.slice(0, 8).toUpperCase()}>{txId?.slice(0, 8).toUpperCase()}</Row></Rows>
          </Receipt>
          <Button size="block" onClick={() => { openPaymentWindow(payUrl); setStep('processing'); }}>Open payment window</Button>
          <Button variant="ghost" size="block" onClick={() => setStep('processing')}>I have already paid</Button>
        </div>
      )}

      {(step === 'processing' || step === 'done') && (
        <div className="slip space-y-5">
          <Receipt>
            <TransferStatus tx={step === 'done' ? { ...pending, phase: 'completed' } : pending} asset={brand.assetCode} simulated={brand.network === 'testnet'} />
            <TransferRows tx={pending} asset={brand.assetCode} fiatLabel={step === 'done' ? 'You paid' : 'You pay'} />
            {tx && <Technical tx={tx} />}
          </Receipt>
          {step === 'done'
            ? <Button size="block" onClick={() => router.push('/home')}>Done</Button>
            : payUrl && pending.phase === 'awaiting_payment' && <Button variant="outline" size="block" onClick={() => openPaymentWindow(payUrl)}>Open the payment window again</Button>}
        </div>
      )}

      {step === 'error' && (
        <div className="slip space-y-5">
          <Receipt>
            <TransferStatus tx={{ ...pending, phase: tx?.phase ?? 'failed' }} asset={brand.assetCode} simulated={brand.network === 'testnet'} />
            <TransferRows tx={pending} asset={brand.assetCode} fiatLabel="Amount" />
          </Receipt>
          {needsTrustline && problem}
          <Button size="block" onClick={() => { setStep('amount'); setError(''); setTx(null); setNeedsTrustline(false); }}>Start again</Button>
          <Link href="/support" className="block text-center text-sm"><span className="link">Get help with this transfer</span></Link>
        </div>
      )}
    </div>
  );
}

function Pair({ left, right }: { left: [string, string]; right: [string, string] }) {
  return <div className="receipt-total"><div><span>{left[0]}</span><strong>{left[1]}</strong></div><div><span>{right[0]}</span><strong>{right[1]}</strong></div></div>;
}
function Back({ onClick }: { onClick: () => void }) {
  return <Button variant="ghost" size="block" onClick={onClick}><ArrowLeft size={16} /> Change amount</Button>;
}

// Open the fiat payment page as a centered popup window (the pattern payment gateways use),
// not a new browser tab. Falls back to a normal tab if the browser blocks the popup.
function openPaymentWindow(url: string): void {
  const w = 460, h = 720;
  const dualLeft = window.screenLeft ?? window.screenX ?? 0;
  const dualTop = window.screenTop ?? window.screenY ?? 0;
  const width = window.innerWidth || document.documentElement.clientWidth || screen.width;
  const height = window.innerHeight || document.documentElement.clientHeight || screen.height;
  const left = dualLeft + (width - w) / 2;
  const top = dualTop + (height - h) / 2;
  const popup = window.open(
    url,
    'payment',
    `popup=yes,width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`,
  );
  if (popup) { popup.focus(); return; }
  window.open(url, '_blank', 'noopener,noreferrer'); // popup blocked → fall back to a tab
}

function friendly(msg: string): string {
  if (/freighter|not installed|not connected/i.test(msg)) return 'You need a connected wallet to receive your money. Install a Stellar wallet and try again.';
  if (/trustline|op_no_trust/i.test(msg)) return 'Your wallet needs to enable this asset first. Open your wallet, add it, then try again.';
  if (/verification|kyc|accepted/i.test(msg)) return 'Please complete identity verification before buying.';
  return 'Something went wrong starting your buy. Please try again.';
}
