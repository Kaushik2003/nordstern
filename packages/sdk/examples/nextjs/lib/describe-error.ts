import { isNordsternError } from '@nordstern/sdk';

/** Plain-language message for any SDK error. Branching is on `err.code`, never on message text. */
export function describeError(e: unknown): { title: string; detail: string; hash?: string; severity: 'error' | 'warn' } {
  if (!isNordsternError(e)) return { title: 'Something went wrong', detail: e instanceof Error ? e.message : String(e), severity: 'error' };
  const hash = 'hash' in e && typeof (e as { hash?: unknown }).hash === 'string' ? (e as { hash: string }).hash : undefined;
  switch (e.code) {
    case 'outcome_unknown': return { title: 'We do not know if this payment went through. Do not pay again.', detail: 'We saved it under Payments to check, at the bottom of this page. Check it there first.', hash, severity: 'warn' };
    case 'duplicate_payment': return { title: 'This payment is already in progress', detail: 'Check the earlier payment, at the bottom of this page, before you try again.', hash, severity: 'warn' };
    case 'wallet_rejected': return { title: 'Your wallet did not sign', detail: e.message, severity: 'warn' };
    case 'network_mismatch': return { title: 'Wrong network', detail: e.message, severity: 'error' };
    case 'amount_out_of_limits': return { title: 'This anchor does not take that amount', detail: 'Try a smaller or larger one.', severity: 'warn' };
    case 'no_eligible_anchor': return { title: 'No anchor can do this right now', detail: 'Try another amount or asset.', severity: 'warn' };
    case 'session_expired': return { title: 'You have been signed out', detail: 'Sign in again to continue.', severity: 'warn' };
    case 'payment_failed': return { title: 'Nothing was sent', detail: e.message, hash, severity: 'warn' };
    default: return { title: 'That did not work', detail: e.message, severity: 'error' };
  }
}
