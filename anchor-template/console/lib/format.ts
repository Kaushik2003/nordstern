import type { BadgeTone } from '@/components/ui/badge';

// ─── Money & time formatting (one source of truth) ──────────────────────────────
export const num = (v: string | number | null | undefined, dp = 2): string =>
  v == null || v === '' ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: dp, minimumFractionDigits: dp });

export const inr = (v: string | number | null | undefined): string =>
  v == null || v === '' ? '—' : `₹${num(v)}`;

// Which currency a transaction leg is in: an anchor bridges INR (fiat) ↔ the token (USDC/$).
//   deposit  (on-ramp):  in = INR,   out = token
//   withdrawal (off-ramp): in = token, out = INR
export const legIsInr = (kind: string, leg: 'in' | 'out'): boolean =>
  kind === 'withdrawal' ? leg === 'out' : leg === 'in';

// Format an on-chain amount with the anchor's asset code (e.g. "10.00 DIDITTEST"). The unit
// is per-anchor, so always pass the code from useAnchor(); do NOT hardcode "USDC".
export const assetAmt = (v: string | number | null | undefined, code: string): string =>
  v == null || v === '' ? '—' : `${num(v)} ${code}`;

/** Seven decimals are exact on Stellar; trailing zeros past the second are noise. */
export const exact = (v: string | number | null | undefined): string =>
  v == null || v === '' ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 7 });

export const dateTime = (v: string | null | undefined): string =>
  v ? new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

// "just now", "3m ago", "2h ago", "5d ago" — for the live activity feed.
export function relativeTime(ms: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export const shortId = (id: string | null | undefined, n = 8): string =>
  id ? (id.length > n * 2 ? `${id.slice(0, n)}…${id.slice(-4)}` : id) : '—';

// ─── Transaction status → tone + human label ────────────────────────────────────
// The Anchor Platform SEP-24 status vocabulary, mapped to the console's semantic tones
// so "is this transaction healthy?" is answerable at a glance in every module.
export function txStatus(status: string): { tone: BadgeTone; label: string; stuck: boolean } {
  const s = status.toLowerCase();
  if (s === 'completed') return { tone: 'success', label: 'Completed', stuck: false };
  if (s === 'refunded') return { tone: 'neutral', label: 'Refunded', stuck: false };
  if (s === 'error') return { tone: 'danger', label: 'Failed', stuck: true };
  if (s === 'expired') return { tone: 'danger', label: 'Expired', stuck: true };
  if (s.startsWith('pending_user')) return { tone: 'warning', label: 'Awaiting customer', stuck: false };
  if (s.startsWith('pending_anchor')) return { tone: 'info', label: 'Processing', stuck: false };
  if (s.startsWith('pending')) return { tone: 'info', label: 'Processing', stuck: false };
  if (s === 'incomplete') return { tone: 'neutral', label: 'Incomplete', stuck: false };
  return { tone: 'neutral', label: words(status), stuck: false };
}

/**
 * How far each side of a transaction has got: 0 not happened, 0.5 being checked, 1 confirmed.
 * The customer app's version is `sidesOf` in its lib/phase.ts.
 */
export function legSides(kind: string, status: string, stellarTx?: string | null): { bank: number; stellar: number } {
  const s = status.toLowerCase();
  if (s === 'completed') return { bank: 1, stellar: 1 };
  const first = s === 'pending_stellar' ? 1 : s === 'pending_anchor' || s === 'pending_external' ? 0.5 : 0;
  const onLedger = stellarTx ? 1 : 0;
  return kind === 'withdrawal' ? { bank: 0, stellar: onLedger || first } : { bank: first, stellar: onLedger };
}

/** Customers buy and sell. "Deposit" and "withdrawal" are the protocol's words, not the operator's. */
export const kindLabel = (kind: string): string => (kind === 'withdrawal' ? 'Sale' : 'Purchase');

/** A transaction leg in its own currency: INR on the bank side, the anchor's asset on the Stellar side. */
export const legAmount = (kind: string, leg: 'in' | 'out', v: string | number | null | undefined, code: string): string =>
  legIsInr(kind, leg) ? inr(v) : assetAmt(v, code);

/** snake_case codes from the server, as a sentence-case phrase. */
export const words = (code: string): string => { const t = code.replace(/[_.]/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
