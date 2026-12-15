'use client';

import { ArrowDown, ArrowRight } from 'lucide-react';
import { useBrand } from '@/components/brand-context';
import { Button } from '@/components/ui';
import { inr } from '@/lib/format';

type Props = {
  buying: boolean;
  amount: string;
  change: (value: string) => void;
  quote: { inrAmount: string; inrPerUnit: string; source: string } | null;
  limits: { min: number | null; max: number | null };
  limitError: string;
  failed: boolean;
  review: () => void;
  busy: boolean;
  children?: React.ReactNode;
};

export function TransferEditor({ buying, amount, change, quote, limits, limitError, failed, review, busy, children }: Props) {
  const { assetCode, fiatCurrency, network } = useBrand();
  const invalid = amount !== '' && (!Number.isFinite(Number(amount)) || Number(amount) <= 0);
  const error = invalid ? 'Enter an amount above zero.' : limitError || (failed ? 'No quote available. Check the amount and try again.' : '');
  const ready = !!quote && !error;
  const fetching = !ready && !error && Number(amount) > 0;

  const asset = (
    <div className="money-field">
      <label htmlFor="asset-amount">{buying ? 'You receive' : 'You send'}</label>
      <div>
        <input id="asset-amount" inputMode="decimal" autoComplete="off" autoFocus placeholder="0.00"
          aria-invalid={!!error} aria-describedby="amount-help" value={amount}
          onChange={e => { if (/^\d*\.?\d*$/.test(e.target.value)) change(e.target.value); }} />
        <b>{assetCode}</b>
      </div>
    </div>
  );
  const fiat = (
    <div className="money-field estimate">
      <span>{buying ? 'You pay' : 'You receive'} (estimate)</span>
      <div><output aria-live="polite" data-loading={fetching || undefined}>{ready ? inr(quote.inrAmount) : '₹0.00'}</output><b>{fiatCurrency}</b></div>
    </div>
  );
  const range = [limits.min != null && `Minimum ${limits.min}`, limits.max != null && `maximum ${limits.max}`].filter(Boolean).join(', ');

  return (
    <div className="exchange-grid">
      <form onSubmit={e => { e.preventDefault(); if (ready && !busy) review(); }}>
        {/* The field you type in comes first, whichever way the money moves. */}
        {asset}
        <div className="rate-line">
          <ArrowDown size={16} aria-hidden />
          {ready ? <span>1 {assetCode} ≈ {inr(quote.inrPerUnit)}</span> : fetching ? <span>Getting a rate…</span> : <span>Enter an amount to see the rate</span>}
        </div>
        {fiat}
        <p id="amount-help" role="status" className={error ? 'amount-error' : ''}>{error || (range ? `${range} ${assetCode}` : `Enter the amount in ${assetCode}`)}</p>
        {children}
        <Button type="submit" size="block" disabled={!ready || busy}>Review {buying ? 'purchase' : 'sale'} <ArrowRight size={16} /></Button>
      </form>
      <aside className="terms">
        <h2>How this works</h2>
        <dl>
          <div><dt>{buying ? 'You pay with' : 'You send from'}</dt><dd>{buying ? `${fiatCurrency}, by UPI or card` : 'Your Stellar wallet'}{buying && network === 'testnet' && ', in test mode'}</dd></div>
          <div><dt>{buying ? 'You receive in' : 'You receive by'}</dt><dd>{buying ? 'Your Stellar wallet' : `${fiatCurrency} bank payout`}{!buying && network === 'testnet' && ', simulated on testnet'}</dd></div>
          <div><dt>Fees</dt><dd>{buying ? 'This quote does not list fees separately. Check the total before you pay.' : 'Shown when you lock the rate, before you send anything.'}</dd></div>
          {quote?.source && <div><dt>Rate from</dt><dd>{quote.source}</dd></div>}
        </dl>
      </aside>
    </div>
  );
}

const ORDER = ['amount', 'confirm', 'pay', 'processing', 'done'];
export function TransferSteps({ step, buying }: { step: string; buying: boolean }) {
  return <StepBar label="Transfer progress" current={ORDER.indexOf(step === 'send' ? 'pay' : step)} steps={['Amount', 'Review', buying ? 'Pay' : 'Send', 'Status']} />;
}

export function StepBar({ steps, current, label }: { steps: string[]; current: number; label: string }) {
  if (current < 0) return null;
  const now = Math.min(current, steps.length - 1);
  return (
    <ol className="steps flow-steps" aria-label={label}>
      {steps.map((name, i) => <li key={name} aria-current={i === now ? 'step' : undefined} data-done={i < current || undefined}>{name}</li>)}
    </ol>
  );
}
