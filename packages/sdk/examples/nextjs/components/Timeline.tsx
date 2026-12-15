import type { AnchorTransaction } from '@nordstern/sdk';

export interface Step { status: string; phase: string; at: Date; terminal: boolean; failed: boolean }

export function toStep(t: AnchorTransaction): Step { return { status: t.status, phase: t.phase, at: new Date(), terminal: t.terminal, failed: t.phase === 'failed' }; }

// Plain words for the SEP-24 statuses. The raw status is shown beside them, since this page is for developers.
const LABEL: Record<string, string> = {
  incomplete: 'Waiting for you to finish on the anchor’s page', pending_user_transfer_start: 'Ready for your payment', pending_user_transfer_complete: 'Payment received',
  pending_external: 'Waiting for the bank or network', pending_anchor: 'The anchor is processing it', on_hold: 'On hold for review', pending_stellar: 'Sent to Stellar',
  pending_trust: 'Your account must accept the asset first', pending_user: 'Waiting for you', completed: 'Completed', refunded: 'Refunded', expired: 'Expired',
  no_market: 'No price available', too_small: 'Amount too small', too_large: 'Amount too large', error: 'Failed',
};
export const statusLabel = (status: string) => LABEL[status] ?? status;

export function Timeline({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  return (
    <ol className="timeline" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={i} className={s.failed ? 'bad' : !s.terminal && i === steps.length - 1 ? 'now' : undefined}>
          {statusLabel(s.status)} <span className="muted small"><span className="mono">{s.status}</span>, {s.at.toLocaleTimeString()}</span>
        </li>
      ))}
    </ol>
  );
}
