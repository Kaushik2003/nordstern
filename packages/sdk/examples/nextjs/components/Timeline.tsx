import type { AnchorTransaction } from '@nordstern/sdk';

export interface Step { status: string; phase: string; at: Date; terminal: boolean; failed: boolean }

export function toStep(t: AnchorTransaction): Step { return { status: t.status, phase: t.phase, at: new Date(), terminal: t.terminal, failed: t.phase === 'failed' }; }

const LABEL: Record<string, string> = {
  incomplete: 'Waiting for you to finish the anchor\'s page', pending_user_transfer_start: 'Ready for the transfer', pending_user_transfer_complete: 'Payment received',
  pending_external: 'Waiting on the external network', pending_anchor: 'Anchor is processing', on_hold: 'On hold for review', pending_stellar: 'Submitted to Stellar',
  pending_trust: 'Needs a trustline for the asset', pending_user: 'Needs your action', completed: 'Completed', refunded: 'Refunded', expired: 'Expired',
  no_market: 'No market available', too_small: 'Amount too small', too_large: 'Amount too large', error: 'Error',
};

export function Timeline({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  return (
    <ol className="timeline" aria-label="Transaction progress">
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const cls = s.failed ? 'bad' : s.terminal ? 'done' : last ? 'now' : '';
        return <li key={i} className={cls}><b>{LABEL[s.status] ?? s.status}</b> <span className="muted small">· {s.status} · {s.at.toLocaleTimeString()}</span></li>;
      })}
    </ol>
  );
}
