# Withdrawal rate lock (R4)

> **Status: IMPLEMENTED + safety follow-up (durable ledger, per-operation identity, payout idempotency, authorised reviews, explicit native confirm).** Not verified against a live Anchor Platform / Horizon / Cashfree: see *Live-integration blockers*.

## Flow

1. **Indicative** — the SEP-24 withdrawal page shows an *estimate* from the anchor's own rate. Nothing is locked; no address or memo is shown; the AP is not told to expect a transfer.
2. **Confirm** — `POST /sep24/interactive/withdraw/confirm` (webview) or `POST /customer/withdraw/:id/confirm` with `{"confirm": true}` (native app; session-authenticated and ownership-checked). Merely opening a page or `GET /customer/withdraw/:id` NEVER locks and reveals no address/memo. Confirmation prices the withdrawal **once**, may be refused by the price guard (enforce mode only, fresh reference only), and writes one **immutable** `withdrawal_quotes` row: rate, USDC, gross INR, fee, **final INR**, `locked_at`, `expires_at` (`WITHDRAWAL_QUOTE_WINDOW_SEC`, default 900), plus audit (reference price, deviation, guard status). Then payment instructions are shown with those terms, and the AP is registered to expect the transfer.
3. **Pay** — the customer sends exactly the quoted USDC with the memo before `expires_at`.
4. **Settle** — every inbound USDC payment to the treasury is ingested from a **durable Horizon cursor** into `treasury_inbound` (one row per payment **operation**). Stored payments are matched to quotes **by memo with no age limit** and recorded in `withdrawal_receipts` (keyed by operation id), classified using the ledger-close time of the transaction's inclusion (never the time we noticed it).
5. **Payout** — only an `accepted` receipt (or an operator-approved one) is paid, at the quote's `amount_inr`. No feed, guard or oracle is consulted.

## Classification (`classifyPayment`)

| Class | Condition | Automatic payout |
|---|---|---|
| `accepted` | exact amount, included in `[locked_at − 5 s skew, expires_at]` (deadline inclusive) | **yes**, at the locked INR |
| `late` | included after `expires_at` | no — review |
| `partial` | less than quoted | no — review |
| `overpaid` | more than quoted | no — review |
| `before_quote` | included before the quote existed | no — review |
| `duplicate` | a second payment after one was already accepted | no — review |
| `no_quote` | funds received for a withdrawal never rate-locked (in flight at deploy, or the customer bypassed the page) | no — review |

Precedence: no quote → duplicate → before_quote → late → partial/overpaid → accepted. Amounts compare as exact decimals.

## Guarantees (each is enforced by the schema or a test on real Postgres)

- **One quote per transaction, immutable.** `UNIQUE(transaction_id)` + `ON CONFLICT DO NOTHING` (concurrent confirmations all get the first writer's terms) + a trigger that rejects `UPDATE`/`DELETE`.
- **One accepted payment per withdrawal.** Per-withdrawal advisory lock + a partial unique index backstop. Re-recording a hash is idempotent (duplicate callbacks, re-scans).
- **One payout per withdrawal.** The existing `withdrawal_payouts` claim; it now stores and **reuses** the agreed amount on every retry (a reclaimed `failed` row used to be paid at a freshly computed amount).
- **Previously agreed amounts are preserved**: an existing `withdrawal_payouts` row wins over everything.
- **No silent repricing, ever.** Anything not `accepted` waits in `/admin/withdrawal-reviews`. Approving pays the locked amount (late/overpaid) or an **explicit operator-entered INR** (partial / no-quote / before-quote / duplicate — there is no agreed rate to apply). A withdrawal can have only one approved/accepted payment.
- **Oracle/feed outages cannot touch an agreed withdrawal**: the payout path imports neither.

## Session lifecycle changes

- A quoted withdrawal's AP session lives for the quote window, not the old fixed 5 minutes; unconfirmed sessions still expire after 5 minutes.
- The reaper runs only after a *successful* detection pass, and never expires a withdrawal that has any payment on record.
- Expired quoted withdrawals stay scanned for 24 h so a late payment is **flagged, not lost**.
- Payable receipts whose AP transaction is no longer `pending_anchor` (an on-time payment noticed after expiry, or an approved late payment) are paid from our own records; an AP transaction already in a terminal state is not patched.

## Treasury ledger (durable, cursor-based)

- `treasuryLedger.ingestTreasury()` walks Horizon `/accounts/{treasury}/payments?join=transactions` ascending from `treasury_scan_state.cursor`. A page and its cursor commit in **one DB transaction**; a Horizon error, crash or restart can delay a payment but never skip it. Catch-up after downtime spans ticks (`maxPagesPerTick`).
- **First run** reads back `TREASURY_SCAN_LOOKBACK_DAYS` (default 30; `0` = the treasury's whole history), then the cursor is authoritative forever.
- **Identity is the payment operation** (`operation_id`), not the transaction hash: one transaction with two payments is two payments, each classified on its own and never silently summed (an operator may approve one with an explicit amount).
- **No monitoring window.** Matching is memo ↔ quote with no age limit, so a payment arriving a week after the session expired is still found, classified `late` and queued. Payments with no memo or an unknown memo stay visible in `GET /admin/withdrawal-excess` (`unmatched`).
- `withdrawal_quotes.memo` is unique: a (very unlikely) memo collision is refused at confirmation rather than ever mixing two customers' payments.

## Payout idempotency (a timeout can never cause a second payout)

`PayoutProvider` contract: `disburse()` is idempotent on `idempotencyKey` (= the SEP-24 transaction id; Cashfree `transfer_id`), throws `PayoutOutcomeUnknownError` when it cannot tell whether the PSP executed the request, `PayoutNotSentError` only when it provably did not, and `status(key)` reports what the PSP holds (`not_found` = never saw it).

| Outcome | Stored as | Re-sent? |
|---|---|---|
| PSP says `completed` | `completed` | never |
| PSP definitively refuses (`failed`, 4xx validation) / provably not sent | `failed` | yes — same amount, same key |
| PSP accepted, still settling (`pending`) | `pending` | no — polled via `status()` |
| Timeout, dropped connection, 5xx, **any unclassified error**, crash mid-call | `unknown` / stale `processing` | **no** — `resolveInFlightPayouts()` asks the PSP: completed → paid; failed/not_found → released for an idempotent retry; pending → wait; lookup fails → stays unresolved |

This also fixes two older behaviours: a `pending` result used to be recorded as `failed` and re-sent every tick, and a thrown error was treated as safely retryable.

## Operator review: authorised, reasoned, audited

- Reading needs any operator session. **Deciding needs an `owner`/`admin` role** (verified via platform-api; on mainnet a missing role is a denial), a coded `reason` and a written `note` (≥ 10 chars). The decision and its record in the hash-chained `audit_logs` commit in one transaction.
- **Excess funds and duplicates are a separate ledger** (`withdrawal_excess`), never part of the agreed payout: an overpayment pays only the quoted USDC and records the surplus; a duplicate can never be paid out (approve is refused) and only needs a disposition — `refunded` (with the 64-hex refund transaction hash) or `retained`, each reasoned and audited.

## Live-integration blockers (do not claim production-ready)

1. **B6** — SDK verified against a real provisioned testnet anchor (user-run).
2. **Anchor Platform `amount_out` and expiry synchronisation** — the locked INR and `expires_at` are not written to the AP transaction (`amount_out`, `user_action_required_by`), so wallets that read those fields from the AP will not show the locked terms. Untested against a live AP; must be verified live before release.
3. Live Horizon (cursor walk, `join=transactions` shape) and live Cashfree (`transfer_id` idempotency, `GET /transfers?transfer_id=`) have only been exercised against faithful fakes.

## Known limits

- Fees are `0.00` (`withdrawalFee()` is the hook); the quote already records fee and net.
- Two partial payments are not summed automatically; an operator resolves them.
- No four-eyes approval yet (single owner/admin decides).
- Existing deposit orders do not yet carry the audit columns (R5).
