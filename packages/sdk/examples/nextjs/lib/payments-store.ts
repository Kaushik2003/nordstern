import type { PaymentRecord } from '@nordstern/sdk';

/**
 * Durable record of payments that may be in flight. THIS is what makes an uncertain outcome recoverable after a
 * reload/crash: the SDK calls `onBeforeSubmit` just before sending, and we write the record synchronously. If the
 * write fails (storage full/blocked), the exception makes the SDK send NOTHING. A production app would use its
 * own database and a uniqueness rule on the anchor transaction id; localStorage only protects this one browser.
 */
const KEY = 'nordstern.example.payments.v1';

export function listRecords(): PaymentRecord[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as PaymentRecord[]; } catch { return []; }
}
export function saveRecord(r: PaymentRecord): void {
  const all = listRecords().filter((x) => x.hash !== r.hash);
  all.push(r);
  localStorage.setItem(KEY, JSON.stringify(all));          // throws if unavailable: the SDK then refuses to submit
  if (!listRecords().some((x) => x.hash === r.hash)) throw new Error('could not persist the payment record');
}
export function removeRecord(hash: string): void {
  try { localStorage.setItem(KEY, JSON.stringify(listRecords().filter((x) => x.hash !== hash))); } catch { /* best effort */ }
}
