import { initiateSep24, getTransaction, buildPaymentXdr, submitXdr } from '@/lib/api';
import { signTransaction } from '@/lib/wallet';
import type { SettlementSession } from '@/lib/settlement';

// Customer-facing money operations, all over the /biz proxy → this anchor's business-server.
// Blockchain terms never surface here; callers speak in "buy / sell / amount / status".

export interface Quote { assetCode: string; assetIssuer?: string; inrPerUnit: string; assetAmount?: string; inrAmount?: string; source: string; minAmount?: number | null; maxAmount?: number | null }

export async function getQuote(amount: number, side: 'buy' | 'sell'): Promise<Quote> {
  const r = await fetch(`/biz/api/quote?amount=${amount}&side=${side}`);
  if (!r.ok) throw new Error('Could not fetch price');
  return r.json();
}

// Start a buy (on-ramp): the wallet has already authorised (session). Returns the anchor
// transaction id + the payment handoff URL for the fiat step.
export async function startBuy(session: SettlementSession, amount: string, assetCode: string): Promise<{ id: string; paymentUrl: string }> {
  const r = await initiateSep24('deposit', amount, session.token, assetCode);
  return { id: r.id, paymentUrl: r.url };
}

export async function startSell(session: SettlementSession, amount: string, assetCode: string): Promise<{ id: string; instructionsUrl: string }> {
  const r = await initiateSep24('withdraw', amount, session.token, assetCode);
  return { id: r.id, instructionsUrl: r.url };
}

// ── Customer-language transaction view ──────────────────────────────────────────
export type Phase = 'awaiting_payment' | 'payment_received' | 'processing' | 'on_hold' | 'completing' | 'completed' | 'failed' | 'refunded';

export interface CustomerTx {
  id: string;
  kind: 'buy' | 'sell';
  phase: Phase;
  assetAmount: string | null;
  inrAmount: string | null;
  createdAt: string | null;
  completedAt: string | null;
  reference: string | null;   // customer-facing reference
  payoutReference?: string | null;   // sell only: bank UTR / PSP payout id
  assetCode?: string;
  // Technical (collapsed under "Advanced details" in the UI):
  rawStatus: string;
  stellarId: string | null;
  destination: string | null;
}

// ── Customer-scoped, session-authenticated (no wallet signing needed) ────────────
// History + a single transaction for THIS anchor, scoped to the signed-in customer's
// linked wallets by the business-server (ns_customer cookie flows through /biz).
export async function myTransactions(): Promise<CustomerTx[]> {
  const r = await fetch('/biz/customer/transactions', { credentials: 'include' });
  if (!r.ok) throw new Error('Could not load your activity');
  const body = (await r.json()) as { transactions: CustomerTx[] };
  return body.transactions;
}

export interface LockedWithdrawal {
  locked: true; treasury: string; memo: string; assetCode: string;
  quote: { amountUsdc: string; inrPerUsdc: string; feeInr: string; amountInr: string; lockedAt: string; expiresAt: string };
}

// Locking is an EXPLICIT customer act: opening a screen never locks a rate or reveals where to send.
// Call this only from a "Confirm and lock rate" button. Idempotent (a repeat returns the same locked terms).
export async function confirmWithdrawal(txId: string): Promise<LockedWithdrawal> {
  const r = await fetch(`/biz/customer/withdraw/${txId}/confirm`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.message ?? 'Could not lock the rate. Nothing was sent.');
  return b as LockedWithdrawal;
}

// Native send: build the asset payment to the treasury with the required memo, sign it in the
// customer's wallet (the "secure confirmation"), and submit. Returns the Stellar tx hash. The
// anchor's Observer then detects it by memo and pays out — the caller just polls status.
export async function sendWithdrawal(from: string, treasury: string, amount: string, memo: string): Promise<string> {
  const xdr = await buildPaymentXdr(from, treasury, amount, memo);
  const signed = await signTransaction(xdr);
  return submitXdr(signed);
}

export async function myTransaction(id: string): Promise<CustomerTx | null> {
  const r = await fetch(`/biz/customer/transactions/${id}`, { credentials: 'include' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Could not load this transaction');
  return r.json();
}

// Start identity verification (DIDIT), tied to the customer identity server-side. Returns
// the hosted verification URL. The client never sets its own status.
export async function startKyc(returnUrl: string): Promise<{ url: string }> {
  const r = await fetch('/biz/customer/kyc/start', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnUrl }),
  });
  if (!r.ok) { const b = await r.json().catch(() => ({})); throw new Error(b.error ?? 'Could not start verification'); }
  return r.json();
}

// Map the SEP-24 status vocabulary to friendly customer phases. Only real statuses.
function toPhase(kind: 'buy' | 'sell', status: string): Phase {
  const s = status.toLowerCase();
  if (s === 'completed') return 'completed';
  if (s === 'refunded') return 'refunded';
  // SEP-24 terminal failures: without these a refused transfer would show a spinner forever.
  if (['error', 'expired', 'no_market', 'too_small', 'too_large'].includes(s)) return 'failed';
  // A compliance review: the customer should know it is paused on purpose, not stuck.
  if (s === 'on_hold') return 'on_hold';
  if (s === 'pending_stellar') return 'completing';
  if (s === 'pending_anchor' || s === 'pending_external') return 'processing';
  if (s.startsWith('pending_user')) return 'awaiting_payment';
  if (s === 'incomplete') return 'awaiting_payment';
  return 'processing';
}

const amt = (a: any): string | null => (a && a.amount != null ? String(a.amount) : null);

export async function getTx(id: string, token: string): Promise<CustomerTx | null> {
  const tx = await getTransaction(id, token);
  if (!tx) return null;
  const kind: 'buy' | 'sell' = tx.kind === 'withdrawal' ? 'sell' : 'buy';
  return {
    id: tx.id,
    kind,
    phase: toPhase(kind, String(tx.status ?? '')),
    assetAmount: amt(tx.amount_out) ?? amt(tx.amount_expected) ?? amt(tx.amount_in),
    inrAmount: amt(tx.amount_in),
    createdAt: tx.started_at ?? null,
    completedAt: tx.completed_at ?? null,
    reference: (tx.id ?? '').slice(0, 8).toUpperCase() || null,
    rawStatus: String(tx.status ?? ''),
    stellarId: tx.stellar_transactions?.[0]?.id ?? null,
    destination: tx.destination_account ?? null,
  };
}
