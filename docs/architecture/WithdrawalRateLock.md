# Withdrawal rate lock (R4)

> **Status: IMPLEMENTED (not yet reviewed in production).** Decisions are the owner's, recorded below.

## Flow

1. **Indicative** — the SEP-24 withdrawal page shows an *estimate* from the anchor's own rate. Nothing is locked; no address or memo is shown; the AP is not told to expect a transfer.
2. **Confirm** — `POST /sep24/interactive/withdraw/confirm` (and, for the native app, opening `GET /customer/withdraw/:id`) prices the withdrawal **once**, may be refused by the price guard (enforce mode only, fresh reference only), and writes one **immutable** `withdrawal_quotes` row: rate, USDC, gross INR, fee, **final INR**, `locked_at`, `expires_at` (`WITHDRAWAL_QUOTE_WINDOW_SEC`, default 900), plus audit (reference price, deviation, guard status). Then payment instructions are shown with those terms, and the AP is registered to expect the transfer.
3. **Pay** — the customer sends exactly the quoted USDC with the memo before `expires_at`.
4. **Settle** — the poller scans the treasury for every USDC payment carrying the memo and records each in `withdrawal_receipts`, **keyed by Stellar tx hash**, classified using the ledger-close time of the transaction's inclusion (never the time we noticed it).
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

## Known limits / follow-ups

- The scan reads the latest 200 treasury transactions per tick (Horizon max). A very busy treasury needs a stored cursor.
- Fees are `0.00` (`withdrawalFee()` is the hook); the quote already records fee and net.
- Two partial payments are not summed automatically; an operator resolves them.
- AP `amount_out` / `user_action_required_by` are not set at lock time (untested against a live AP).
- Existing deposit orders do not yet carry the audit columns (R5).
