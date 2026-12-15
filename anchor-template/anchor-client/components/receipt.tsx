'use client';

import { useState } from 'react';
import { ArrowRight, Check, Copy } from 'lucide-react';
import { cn } from '@/lib/cn';
import { dateTime } from '@/lib/format';
import type { CustomerTx } from '@/lib/anchor';
import { STAGES, isFinal, phaseOf, sidesOf, stageOf, transferTitle } from '@/lib/phase';
import { Journey } from '@/components/iso';
import { Badge } from '@/components/ui';

// The receipt is the app's one recurring object. A transfer keeps the same slip from review,
// through tracking, to history, so the customer always knows where to look.

export function Receipt({ className, children, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('receipt', className)} {...p}>{children}</div>;
}

/**
 * The top of a slip: what the customer gives, an arrow, and what they get, each with its state in words.
 * `journey` draws the trip between the bank and the wallet above them.
 */
export function SlipNote({ left, right, order = 'bank-first', journey }: {
  left: { amount: React.ReactNode; state: string }; right: { amount: React.ReactNode; state: string };
  order?: 'bank-first' | 'stellar-first'; journey?: { sent: number; arrived: number; stopped?: boolean };
}) {
  return (
    <div className="slip-note" data-order={order}>
      {journey && <Journey {...journey} from={order === 'bank-first' ? 'bank' : 'wallet'} to={order === 'bank-first' ? 'wallet' : 'bank'} className="slip-art" />}
      <p><b>{left.amount}</b><span>{left.state}</span></p>
      <ArrowRight className="size-5 text-muted" aria-hidden />
      <p><b>{right.amount}</b><span>{right.state}</span></p>
    </div>
  );
}

const rupees = (v: string | null) => (v == null ? '—' : `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`);

function TransferNote({ tx, asset, simulated }: { tx: CustomerTx; asset: string; simulated: boolean }) {
  const { bank, stellar } = sidesOf(tx.kind, tx.phase);
  const stopped = tx.phase === 'failed' || tx.phase === 'refunded';
  const say = (n: number, done: string, waiting: string) => (stopped ? 'Stopped' : n === 1 ? done : n ? 'Checking' : waiting);
  const buy = tx.kind === 'buy';
  const money = { amount: rupees(tx.inrAmount), state: say(bank, buy ? 'Payment received' : simulated ? 'Payout simulated' : 'Paid out', buy ? 'Not paid yet' : 'Not paid out yet') };
  const token = { amount: <>{tx.assetAmount ?? '—'} {asset}</>, state: say(stellar, buy ? 'In your wallet' : 'Received from you', buy ? 'Not sent yet' : 'Not received yet') };
  return (
    <SlipNote order={buy ? 'bank-first' : 'stellar-first'} journey={{ sent: buy ? bank : stellar, arrived: buy ? stellar : bank, stopped }}
      {...(buy ? { left: money, right: token } : { left: token, right: money })} />
  );
}

export function Rows({ children }: { children: React.ReactNode }) {
  return <dl className="receipt-rows">{children}</dl>;
}

export function Row({ label, children, strong, mono, copy }: { label: string; children: React.ReactNode; strong?: boolean; mono?: boolean; copy?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={cn(strong && 'text-lg font-semibold', mono && 'break-all font-mono text-[13px]')}>
        {children ?? '—'}{copy && <CopyButton value={copy} label={`Copy ${label.toLowerCase()}`} />}
      </dd>
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="copy" aria-label={copied ? 'Copied' : label}
      onClick={() => navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }).catch(() => {})}>
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </button>
  );
}

/** Vertical progress. `current` is the index under way; steps before it are done. */
export function Progress({ steps, current, stopped }: { steps: readonly string[]; current: number; stopped?: boolean }) {
  return (
    <ol className="steps-upright progress" aria-label="Progress">
      {steps.map((label, i) => (
        <li key={label} data-done={i < current || undefined} data-stopped={(i === current && stopped) || undefined} aria-current={i === current ? 'step' : undefined}>
          {label}
        </li>
      ))}
    </ol>
  );
}

/** Status heading and progress for a buy or sell, shared by the live screens and the transfer page. */
export function TransferStatus({ tx, asset, simulated }: { tx: CustomerTx; asset: string; simulated: boolean }) {
  const phase = phaseOf(tx.phase);
  const note = {
    awaiting_payment: tx.kind === 'buy' ? 'Finish the payment in the payment window. We check for it automatically.' : 'Send the funds from your wallet before the quote expires.',
    completed: tx.kind === 'buy' ? 'The funds are in your wallet.' : simulated ? 'The payout was simulated. No money was sent to a bank account.' : 'The payout was issued to your bank account.',
    failed: 'This transfer did not complete. If you were charged, contact support with the reference below.',
    refunded: 'This transfer was returned. Contact support with the reference below if you cannot see the funds.',
  }[tx.phase as string] ?? 'You can close this screen. The transfer continues and its status stays in Activity.';
  return (
    <>
      <TransferNote tx={tx} asset={asset} simulated={simulated} />
      <div className="px-5 py-6 sm:px-7">
      <div aria-live="polite">
        <Badge tone={phase.tone}>{phase.label}</Badge>
        <h1 className="!mt-3 !text-2xl">{transferTitle(tx, asset)}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">{note}</p>
      </div>
      {!isFinal(tx.phase) && <Progress steps={STAGES[tx.kind]} current={stageOf(tx.phase)} />}
      </div>
    </>
  );
}

export function TransferRows({ tx, asset, fiatLabel }: { tx: CustomerTx; asset: string; fiatLabel: string }) {
  const inr = tx.inrAmount == null ? '—' : `₹${Number(tx.inrAmount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <Rows>
      <Row label={fiatLabel} strong>{inr}</Row>
      <Row label={asset}>{tx.assetAmount ?? '—'}</Row>
      <Row label="Reference" mono copy={tx.reference ?? tx.id}>{tx.reference ?? tx.id}</Row>
      {tx.payoutReference && <Row label="Payout reference" mono copy={tx.payoutReference}>{tx.payoutReference}</Row>}
      <Row label="Started">{dateTime(tx.createdAt)}</Row>
      {tx.completedAt && <Row label="Completed">{dateTime(tx.completedAt)}</Row>}
    </Rows>
  );
}

/** Ledger identifiers: useful to support and to the curious, noise to everyone else. */
export function Technical({ tx }: { tx: CustomerTx }) {
  return (
    <details className="technical">
      <summary>Technical details</summary>
      <Rows>
        <Row label="Transfer ID" mono copy={tx.id}>{tx.id}</Row>
        <Row label="Status code" mono>{tx.rawStatus}</Row>
        {tx.stellarId && <Row label="Stellar transaction" mono copy={tx.stellarId}>{tx.stellarId}</Row>}
        {tx.destination && <Row label="Wallet" mono copy={tx.destination}>{tx.destination}</Row>}
      </Rows>
    </details>
  );
}
