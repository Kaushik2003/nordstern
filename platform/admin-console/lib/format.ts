/** Presentation helpers shared across the admin views. Times are shown in the reader's own zone. */
type When = string | Date | null | undefined;

export const formatDate = (v: When) => (v ? new Date(v).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Never');
export const formatDateTime = (v: When) => (v ? new Date(v).toLocaleString('en-IN', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never');

/** "3h ago", for feeds where the exact time is noise. */
export function timeAgo(v: When): string {
  if (!v) return 'Never';
  const s = Math.floor((Date.now() - new Date(v).getTime()) / 1000);
  for (const [secs, label] of [[2592000, 'mo'], [86400, 'd'], [3600, 'h'], [60, 'm']] as const) if (s >= secs) return `${Math.floor(s / secs)}${label} ago`;
  return 'Just now';
}

export function duration(start: When, end: When): string {
  if (!start || !end) return '—';
  const s = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000);
  return s < 1 ? 'Under 1s' : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** Shorten the middle of a long id. `tail: 0` clips the end instead. */
export function truncate(v: string | null | undefined, head = 6, tail = 4): string {
  if (!v) return '—';
  if (v.length <= head + tail + 1) return v;
  return tail === 0 ? `${v.slice(0, head)}…` : `${v.slice(0, head)}…${v.slice(-tail)}`;
}

/** `application.approved` and `provision_anchor` as a sentence: "Application approved", "Provision anchor". */
export function words(v: string | null | undefined): string {
  if (!v) return '—';
  const s = v.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._]/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const PROVIDERS: Record<string, string> = { razorpay: 'Razorpay', cashfree: 'Cashfree', didit: 'Didit', treasury: 'Treasury' };
export const providerName = (v: string) => PROVIDERS[v.toLowerCase()] ?? words(v);
