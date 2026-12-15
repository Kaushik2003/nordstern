import type { Sep24Status } from './transactionModel.js';

/**
 * Customer-language stage of a SEP-24 transaction. This is the SAME vocabulary and mapping the
 * customer app already uses (`anchor-template/anchor-client/lib/anchor.ts: toPhase`), so the app can
 * adopt the SDK without changing what users see; a parity test pins the two together and lists the
 * deliberate differences. `phase` is for display — decisions (stop polling, allow payment, show an
 * error) must use `status` / `terminal`.
 */
export type Phase = 'awaiting_payment' | 'payment_received' | 'processing' | 'on_hold' | 'completing' | 'completed' | 'failed' | 'refunded';

/**
 * Identical to the customer app's mapping. `on_hold` is a compliance review, shown as "In review".
 * Known, deliberately NOT changed here (so the two stay in lock-step; fix both together):
 *  - `pending_user_transfer_complete` (withdrawal: payment received, funds ready to collect) → "awaiting_payment"
 *  - `pending_trust` (user must add a trustline) → "processing"
 */
export function phaseOf(status: Sep24Status): Phase {
  switch (status) {
    case 'completed': return 'completed';
    case 'refunded': return 'refunded';
    case 'error': case 'expired': case 'no_market': case 'too_small': case 'too_large': return 'failed';
    case 'on_hold': return 'on_hold';
    case 'pending_stellar': return 'completing';
    case 'pending_anchor': case 'pending_external': return 'processing';
    case 'pending_user_transfer_start': case 'pending_user_transfer_complete': case 'pending_user': case 'incomplete': return 'awaiting_payment';
    default: return 'processing';   // pending_trust
  }
}
