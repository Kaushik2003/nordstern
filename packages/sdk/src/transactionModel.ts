import { z } from 'zod';
import { type IssuedAsset, assetEquals, parseAsset } from './assets.js';
import { InvalidResponseError } from './errors.js';
import { type Money, money } from './money.js';
import { StrKey } from '@stellar/stellar-sdk';
import { type Phase, phaseOf } from './phase.js';

/**
 * SEP-24 v3.8.0 transaction model. The status set is the spec's closed vocabulary: an unknown
 * status is rejected rather than guessed at, because terminal-state handling (stop polling,
 * allow/forbid payment) depends on knowing exactly what each one means.
 */
export const SEP24_STATUSES = [
  'incomplete', 'pending_user_transfer_start', 'pending_user_transfer_complete', 'pending_external', 'pending_anchor', 'on_hold',
  'pending_stellar', 'pending_trust', 'pending_user', 'completed', 'refunded', 'expired', 'no_market', 'too_small', 'too_large', 'error',
] as const;
export type Sep24Status = (typeof SEP24_STATUSES)[number];

/** Terminal per SEP-24: no further transitions will happen. */
export const TERMINAL_STATUSES: ReadonlySet<Sep24Status> = new Set(['completed', 'refunded', 'expired', 'no_market', 'too_small', 'too_large', 'error']);
export const isTerminalStatus = (s: Sep24Status): boolean => TERMINAL_STATUSES.has(s);

const dec = z.string().regex(/^\d{1,18}(\.\d{1,18})?$/);
const iso = z.string().datetime({ offset: true });
const assetStr = z.string().max(120);
const memoType = z.enum(['text', 'id', 'hash']);

const wireTransaction = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  kind: z.enum(['deposit', 'withdrawal']),
  status: z.enum(SEP24_STATUSES),
  more_info_url: z.string().max(2048).optional(),
  amount_in: dec.nullish(), amount_in_asset: assetStr.nullish(),
  amount_out: dec.nullish(), amount_out_asset: assetStr.nullish(),
  amount_fee: dec.nullish(), amount_fee_asset: assetStr.nullish(),
  fee_details: z.object({ total: dec, asset: assetStr }).passthrough().nullish(),
  started_at: iso,
  completed_at: iso.nullish(), updated_at: iso.nullish(), user_action_required_by: iso.nullish(),
  stellar_transaction_id: z.string().regex(/^[0-9a-f]{64}$/).nullish(),
  external_transaction_id: z.string().max(200).nullish(),
  message: z.string().max(1000).nullish(),
  kyc_verified: z.boolean().nullish(),
  from: z.string().max(200).nullish(), to: z.string().max(200).nullish(),
  withdraw_anchor_account: z.string().max(100).nullish(),
  withdraw_memo: z.string().max(200).nullish(),
  withdraw_memo_type: memoType.nullish(),
}).passthrough();
export const wireTransactionResponse = z.object({ transaction: wireTransaction }).passthrough();
export type WireTransaction = z.output<typeof wireTransaction>;

export interface WithdrawalInstructions {
  anchorAccount: string;
  memo?: { type: 'text' | 'id' | 'hash'; value: string };
}

export interface AnchorTransaction {
  id: string;
  kind: 'deposit' | 'withdrawal';
  status: Sep24Status;
  /** Coarse, UI-friendly stage. For any decision in code use `status`. */
  phase: Phase;
  /** No further changes will happen (SEP-24 terminal set). */
  terminal: boolean;
  startedAt: Date;
  updatedAt?: Date;
  completedAt?: Date;
  userActionRequiredBy?: Date;
  /** Present only when its asset is known (stated by the anchor, or implied by the transaction we started). */
  amountIn?: Money;
  amountOut?: Money;
  fee?: Money;
  stellarTransactionId?: string;
  externalTransactionId?: string;
  message?: string;
  /** Anchor-supplied page for the user. Untrusted link: it may legitimately point off the anchor's domain. */
  moreInfoUrl?: string;
  kycVerified?: boolean;
  /** Withdrawals only, and only once the anchor is ready to receive the payment. */
  withdrawal?: WithdrawalInstructions;
}

/** What we already know about this transaction because WE started it. */
export interface TransactionHint { asset?: IssuedAsset }

const bad = (why: string) => new InvalidResponseError(`Anchor transaction is invalid (${why})`);

/**
 * Wire → model. `from`/`to` carry Stellar addresses only on one side (deposit `to`, withdrawal
 * `from`); where present they MUST be the session's account, or the transaction is not ours.
 */
export function normalizeTransaction(w: WireTransaction, ctx: { account: string; hint?: TransactionHint }): AnchorTransaction {
  const owner = w.kind === 'deposit' ? w.to : w.from;
  if (owner && StrKey.isValidEd25519PublicKey(owner) && owner !== ctx.account) throw bad('it belongs to a different account');

  const leg = (amount: string | null | undefined, asset: string | null | undefined, implied: IssuedAsset | undefined, impliedFor: 'in' | 'out'): Money | undefined => {
    if (amount == null) return undefined;
    let a;
    if (asset) { try { a = parseAsset(asset); } catch { throw bad('unrecognised asset'); } }
    else if (implied && ((w.kind === 'withdrawal') === (impliedFor === 'in'))) a = implied;  // the stellar side of what we started
    if (!a) return undefined;
    if (implied && a.kind === 'stellar' && a.code === implied.code && !assetEquals(a, implied)) throw bad('asset issuer differs from the one requested');
    try { return money(a, amount, { allowZero: true }); } catch { throw bad('amount does not fit the asset\'s precision'); }
  };

  const fee = w.fee_details ? (() => { try { return money(parseAsset(w.fee_details.asset), w.fee_details.total, { allowZero: true }); } catch { throw bad('fee'); } })()
    : leg(w.amount_fee, w.amount_fee_asset, ctx.hint?.asset, 'in');

  let withdrawal: WithdrawalInstructions | undefined;
  if (w.kind === 'withdrawal' && w.withdraw_anchor_account) {
    withdrawal = { anchorAccount: w.withdraw_anchor_account, ...(w.withdraw_memo && w.withdraw_memo_type ? { memo: { type: w.withdraw_memo_type, value: w.withdraw_memo } } : {}) };
  }
  let moreInfoUrl: string | undefined;
  if (w.more_info_url) {
    try { const u = new URL(w.more_info_url); if (u.protocol === 'https:' || u.protocol === 'http:') moreInfoUrl = u.toString(); } catch { /* ignore: purely informational */ }
  }
  return {
    id: w.id, kind: w.kind, status: w.status, phase: phaseOf(w.status), terminal: isTerminalStatus(w.status),
    startedAt: new Date(w.started_at),
    ...(w.updated_at ? { updatedAt: new Date(w.updated_at) } : {}),
    ...(w.completed_at ? { completedAt: new Date(w.completed_at) } : {}),
    ...(w.user_action_required_by ? { userActionRequiredBy: new Date(w.user_action_required_by) } : {}),
    amountIn: leg(w.amount_in, w.amount_in_asset, ctx.hint?.asset, 'in'),
    amountOut: leg(w.amount_out, w.amount_out_asset, ctx.hint?.asset, 'out'),
    fee,
    ...(w.stellar_transaction_id ? { stellarTransactionId: w.stellar_transaction_id } : {}),
    ...(w.external_transaction_id ? { externalTransactionId: w.external_transaction_id } : {}),
    ...(w.message ? { message: w.message } : {}),
    ...(moreInfoUrl ? { moreInfoUrl } : {}),
    ...(w.kyc_verified != null ? { kycVerified: w.kyc_verified } : {}),
    ...(withdrawal ? { withdrawal } : {}),
  };
}
