import type { CustomerTx, Phase } from '@/lib/anchor';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

// The one place a transfer status becomes words and a colour. Home, Activity, the transfer page
// and the live buy/sell screens all read from here, so a status never has two names.
export const PHASES: Record<Phase, { label: string; tone: Tone }> = {
  awaiting_payment: { label: 'Awaiting payment', tone: 'warning' },
  payment_received: { label: 'Payment received', tone: 'info' },
  processing: { label: 'Processing', tone: 'info' },
  on_hold: { label: 'In review', tone: 'warning' },
  completing: { label: 'Almost done', tone: 'info' },
  completed: { label: 'Completed', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  refunded: { label: 'Refunded', tone: 'neutral' },
};

export const phaseOf = (phase: string): { label: string; tone: Tone } =>
  PHASES[phase as Phase] ?? { label: phase, tone: 'neutral' };

export const isFinal = (phase: string) => phase === 'completed' || phase === 'failed' || phase === 'refunded';

/** "Bought" only once it is true. A pending or failed transfer must never read as done. */
export function transferTitle(tx: Pick<CustomerTx, 'kind' | 'phase' | 'assetAmount'>, asset: string): string {
  const amount = `${tx.assetAmount ?? ''} ${asset}`.trim();
  const buy = tx.kind === 'buy';
  if (tx.phase === 'completed') return `${buy ? 'Bought' : 'Sold'} ${amount}`;
  if (tx.phase === 'failed') return `${buy ? 'Purchase' : 'Sale'} of ${amount} failed`;
  if (tx.phase === 'refunded') return `${buy ? 'Purchase' : 'Sale'} of ${amount} refunded`;
  return `${buy ? 'Buying' : 'Selling'} ${amount}`;
}

/** Steps of a live transfer, in the order they happen. */
export const STAGES = {
  buy: ['Payment', 'Payment check', 'Delivery to your wallet'],
  sell: ['Your transfer', 'Transfer check', 'Payout'],
} as const;

/** Index of the stage in progress; equals the stage count once everything is done. */
export const stageOf = (phase: string): number =>
  phase === 'awaiting_payment' ? 0 : phase === 'completed' ? 3 : phase === 'completing' ? 2 : 1;

/** How far each side of a transfer has got: 0 not happened, 0.5 being checked, 1 confirmed. */
export function sidesOf(kind: 'buy' | 'sell', phase: string): { bank: number; stellar: number } {
  if (phase === 'completed') return { bank: 1, stellar: 1 };
  const first = phase === 'completing' ? 1 : phase === 'processing' || phase === 'payment_received' ? 0.5 : 0;
  return kind === 'buy' ? { bank: first, stellar: 0 } : { bank: 0, stellar: first };
}
