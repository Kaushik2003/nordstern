import type { Sep24Status } from './transactionModel.js';

/**
 * Customer-language stage of a SEP-24 transaction. This is the SAME vocabulary and mapping the
 * customer app already uses (`anchor-template/anchor-client/lib/anchor.ts: toPhase`), so the app can
 * adopt the SDK without changing what users see; a parity test pins the two together and lists the
 * deliberate differences. `phase` is for display — decisions (stop polling, allow payment, show an
 * error) must use `status` / `terminal`.
 */
export type Phase = 'awaiting_payment' | 'payment_received' | 'processing' | 'completing' | 'completed' | 'failed' | 'refunded';

/**
 * Differences from the customer app's current mapping, all about TERMINAL correctness: SEP-24 says
 * `no_market`, `too_small` and `too_large` are terminal failures, but the app maps them to
 * "processing" (it would show a spinner forever). Everything else is identical.
 * Known, deliberately NOT changed here (so the two stay in lock-step; fix both together):
 *  - `pending_user_transfer_complete` (withdrawal: payment received, funds ready to collect) → "awaiting_payment"
 *  - `pending_trust` (user must add a trustline) → "processing"
 */
export function phaseOf(status: Sep24Status): Phase {
  switch (status) {
    case 'completed': return 'completed';
    case 'refunded': return 'refunded';
    case 'error': case 'expired': case 'no_market': case 'too_small': case 'too_large': return 'failed';
    case 'pending_stellar': return 'completing';
    case 'pending_anchor': case 'pending_external': return 'processing';
    case 'pending_user_transfer_start': case 'pending_user_transfer_complete': case 'pending_user': case 'incomplete': return 'awaiting_payment';
    default: return 'processing';   // on_hold, pending_trust
  }
}
