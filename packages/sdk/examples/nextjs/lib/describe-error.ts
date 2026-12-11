import { isNordsternError } from '@nordstern/sdk';

/** Plain-language message for any SDK error. Branching is on `err.code`, never on message text. */
export function describeError(e: unknown): { title: string; detail: string; hash?: string; severity: 'error' | 'warn' } {
  if (!isNordsternError(e)) return { title: 'Something went wrong', detail: e instanceof Error ? e.message : String(e), severity: 'error' };
  const hash = 'hash' in e && typeof (e as { hash?: unknown }).hash === 'string' ? (e as { hash: string }).hash : undefined;
  switch (e.code) {
    case 'outcome_unknown': return { title: 'Payment status unknown — do NOT pay again', detail: 'We could not confirm whether the payment went through. Use "Check" in Recovery below; the transaction hash is saved.', hash, severity: 'warn' };
    case 'duplicate_payment': return { title: 'Payment already in progress', detail: 'An earlier payment for this transaction has not been resolved. Recover it first.', hash, severity: 'warn' };
    case 'wallet_rejected': return { title: 'Wallet did not sign', detail: e.message, severity: 'warn' };
    case 'network_mismatch': return { title: 'Wrong network', detail: e.message, severity: 'error' };
    case 'amount_out_of_limits': return { title: 'Amount outside the anchor limits', detail: 'Try a different amount.', severity: 'warn' };
    case 'no_eligible_anchor': return { title: 'No anchor can serve this', detail: 'Try another amount or asset.', severity: 'warn' };
    case 'session_expired': return { title: 'Session expired', detail: 'Authenticate again.', severity: 'warn' };
    case 'payment_failed': return { title: 'Payment not sent', detail: e.message, hash, severity: 'warn' };
    default: return { title: 'Request failed', detail: e.message, severity: 'error' };
  }
}
