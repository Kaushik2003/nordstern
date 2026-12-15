# Runbook: international QR payments (testnet)

Scope: the `qrpay` capability only. Console: **QR payments** (`/qr-payments`). Everything here is testnet; nothing in this runbook moves real money.

## Daily checks
- Console → QR payments: *Awaiting review* should be 0; *Stuck over 10 minutes* should be 0; *Last reconciliation* should be recent (the worker runs every 5 s per instance).
- `GET /admin/qrpay/health` returns the same numbers with per-state counts.

## A payment is stuck
1. Open it in the console: the event timeline shows the last transition and the reason.
2. **Reconcile now** (or `POST /admin/qrpay/reconcile`) advances every open payment; safe next to the worker.
3. `order_unknown` (ambiguous creation): the system reads the provider's order list; it needs ~5 minutes after the quote expires to conclude. Do **not** re-create the order by hand.
4. `submit_unknown`: it resolves from the transaction hash on Horizon; never resubmit the signed XDR.
5. `verifying`/`onchain_confirmed` for long: the provider may be down; the system backs off and retries. After 10 attempts it moves to review.

## Review queue (`needs_review`)
Reasons and what they mean: `funds_sent_provider_failed` (the USDC left the wallet, the provider did not settle), `onchain_mismatch`, `late_payment_onchain`, `order_recovery_ambiguous`, `order_unknown_unresolved`, `verify_pending_timeout`, `submitted_not_found`.
1. Check the transaction on the Stellar testnet explorer (hash in the console), and the provider order (id in the console).
2. If funds are stranded, contact the provider (sandbox support: `support@gaian.network`) with the order id and tx hash. **There is no automatic refund and none should be promised to the customer.**
3. Record the outcome: *Refunded off-platform*, *Confirmed delivered*, or *Closed, no action*, with a coded reason and a note of at least 10 characters. Owner/admin only; audited.

## Never
- Never call the provider's `verify` by hand with a hash that has not been confirmed on the ledger against *this* order: a failed verify is **terminal** and cannot be undone.
- Never pay (or let anyone pay) after the quote's window: the provider honours late payments but nothing guarantees the rate or the outcome.
- Never run this against mainnet or the production provider host: the module refuses to start.

## Credentials
Provider keys live only in the server environment (`GAIAN_SANDBOX_API_KEY`, `GAIAN_SANDBOX_SECRET_KEY`). Rotate in the provider dashboard, update the environment, restart. Keys are never stored in the DB, logs or browser.
