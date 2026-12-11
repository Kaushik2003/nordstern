import BigNumber from 'bignumber.js';
import { patchTransaction } from './platform.js';
import { priceNewOrder } from './pricing.js';
import { generateMemo } from './stellar.js';
import { getQuote, isExpired, lockQuote, type WithdrawalQuote } from './withdrawalQuotes.js';

// The customer's explicit "confirm this withdrawal": price it ONCE (anchor's own rate; the guard may refuse to START),
// freeze the terms, and tell the Anchor Platform to expect the transfer. Idempotent: every later call (reload, retry,
// concurrent request, the native app) returns the same locked quote and never prices again — so a feed or oracle
// outage can only ever prevent a NEW withdrawal from starting, never touch one already agreed.
export type ConfirmResult =
  | { kind: 'locked' | 'existing'; quote: WithdrawalQuote }
  | { kind: 'expired'; quote: WithdrawalQuote }
  | { kind: 'unavailable'; message: string }
  | { kind: 'blocked'; reasons: string[] };

/** Fee schedule hook. Today every withdrawal is fee-free; the locked quote still records the (zero) fee explicitly. */
export const withdrawalFee = (_grossInr: string): string => '0.00';

export async function confirmWithdrawal(transactionId: string, usdcAmount: string): Promise<ConfirmResult> {
  const memo = generateMemo(transactionId);
  const expect = () => patchTransaction(transactionId, { status: 'pending_user_transfer_start', memo, memo_type: 'text' });

  const existing = await getQuote(transactionId);
  if (existing) {
    if (isExpired(existing)) return { kind: 'expired', quote: existing };
    await expect();
    return { kind: 'existing', quote: existing };
  }

  const priced = await priceNewOrder(usdcAmount);
  if (priced.kind === 'unavailable') return { kind: 'unavailable', message: priced.message };
  if (priced.kind === 'blocked') return { kind: 'blocked', reasons: priced.assessment.verdict.reasons.map((r) => r.code) };

  const fee = withdrawalFee(priced.inrAmount);
  const net = new BigNumber(priced.inrAmount).minus(fee);
  if (!net.isFinite() || net.lte(0)) return { kind: 'unavailable', message: 'amount too small after fees' };
  const v = priced.assessment.verdict;
  let quote: WithdrawalQuote;
  try {
    ({ quote } = await lockQuote({
    transactionId, amountUsdc: usdcAmount, memo,
    inrPerUsdc: priced.inrPerUsdc, grossInr: priced.inrAmount, feeInr: fee, amountInr: net.toFixed(2), rateSource: priced.rateSource,
    audit: { referenceInrPerUsdc: priced.assessment.reference?.inrPerUsdc ?? null, deviationBps: v.deviationBps, guardStatus: v.status, guardMode: v.mode },
    }));
  } catch (e) {
    // memo is unique: a (vanishingly rare) collision with another withdrawal is refused rather than risking two customers' payments mixing
    if ((e as { code?: string }).code === '23505') return { kind: 'unavailable', message: 'reference collision — start a new withdrawal' };
    throw e;
  }
  // Concurrent confirmations race on lockQuote; whoever lost gets the winner's row (terms may differ from what THEY priced).
  if (isExpired(quote)) return { kind: 'expired', quote };
  await expect();
  return { kind: 'locked', quote };
}
