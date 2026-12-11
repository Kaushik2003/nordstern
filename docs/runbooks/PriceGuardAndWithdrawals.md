# Runbook — price guard, withdrawal reviews, stuck payouts

> Scope: the business-server of a provisioned anchor. All `/admin` calls need an operator session; **deciding** needs an owner/admin.

## 1. A deposit/withdrawal is refused with "paused for a price check"
Only happens in `enforce` mode, on a fresh reference that disagrees by ≥ `blockBps` or a USDC depeg.
1. Console → **Pricing & Limits → Price oracle**: compare the anchor's rate with the reference; check the reference age.
2. If the **anchor's rate is wrong** (stale cache, bad feed), fix the feed. If the **reference is wrong/odd**, switch the mode to `advisory` (reason `incident_response`, with a note). The change is immediate and audited.
3. Nothing already agreed is affected; only new orders are refused.

## 2. The oracle shows "unavailable"
Harmless to customers (the guard steps aside). Check `REFLECTOR_RPC_URL` health, then the breaker (it re-opens after 60 s). Prefer a dedicated RPC endpoint in production.

## 3. A withdrawal payment is "held"
Console → **Compliance → Withdrawal reviews**.
| Class | Meaning | Typical decision |
|---|---|---|
| late | included after the quote expired | approve at the locked rate if you accept it, else reject and refund |
| partial | less than quoted | approve with an explicit INR amount, or reject and refund |
| overpaid | more than quoted | approve (pays the quoted amount); then resolve the **excess** |
| before quote / no quote | no agreed rate | approve only with an explicit INR amount |
| duplicate | a second payment | never paid; resolve under **Excess funds** |
Every decision needs a reason and a note. Verify on a Stellar explorer (the operation id and inclusion time are shown) before approving.

## 4. Refunding excess or duplicate funds
Send the refund on-chain, then mark the excess record **refunded** with the refund's 64-hex transaction hash (or **retained**, with a reason).

## 5. A payout is `unknown` or `pending`
`unknown` means the PSP may have paid and we lost the answer. **Do not pay manually.** The poller asks the PSP (`status`) every tick: completed → recorded; failed or not found → released for an idempotent retry; pending → waits. If the provider cannot report status, check the PSP dashboard for the transfer id (= the SEP-24 transaction id) before doing anything.

## 6. Payments are not being detected
Check the poller log for `horizon` errors. The treasury cursor lives in `nordstern.treasury_scan_state`; after downtime it resumes from there automatically. `TREASURY_SCAN_LOOKBACK_DAYS=0` plus clearing the cursor row forces a full-history re-ingest (idempotent).

## 7. Known live-integration blockers
B6, Anchor Platform `amount_out` / expiry sync, live Horizon and Cashfree verification. See `docs/architecture/WithdrawalRateLock.md`.
