# B6 and live-integration checklist (testnet)

B6 and the two items after it are **production release blockers** (`docs/architecture/WithdrawalRateLock.md`). None can be closed from a laptop: they need a real provisioned testnet anchor
(control-plane, Anchor Platform 5.0.1, business-server, aggregator, Traefik) and, for part C, real Horizon and Cashfree sandbox credentials. They are not required to demo on testnet.
Record evidence for every box (command output, transaction ids). A box is ticked only against the real stack.

## Preconditions
- Deployment per `docs/runbooks/ReleaseReadiness.md` section 4 done; anchor `<slug>` provisioned, registered in the aggregator, `stellar.toml` reachable.
- Funded testnet wallet with a trustline to the anchor's asset; a second wallet for negative tests; `NORDSTERN_TEST_SECRET` only ever a throwaway testnet key.
- Anchor Platform Platform API reachable from the operator shell (default `:8085`) to read raw transactions.

## Part A, B6: the SDK against a real anchor
Follow `packages/sdk/tests/integration/README.md` in this order and tick each:
1. [ ] Anchor probe: `npx tsx scripts/probe-anchor.ts https://<anchor-host>` (aggregator-service): all PASS.
2. [ ] Registry doctor dry-run: no stale domains, no network mismatches.
3. [ ] `NORDSTERN_AGGREGATOR_URL=… NORDSTERN_ANCHOR_ID=… npm run test:integration` (suites 01 to 03): all pass; keep `b6-report.json`.
4. [ ] Interactive withdrawal by hand (`npm run live -- withdraw-start 10` … `withdraw-pay <id>` … to `completed`).
5. [ ] Interactive deposit by hand (`deposit-start 10`, trust if asked, to `completed`).
6. [ ] Gated automated payment (suite 04) with a throwaway testnet key.
7. [ ] Crash-recovery drill: kill the process right after the recorded hash is printed, re-run, it must recover the earlier record and not pay twice.
8. [ ] The ten assumptions table in that README confirmed or the SDK/anchor fixed (never by relaxing a host or issuer check).
9. [ ] SEP-45 login with a passkey wallet through the SDK against this anchor (contract account; deposits only).

## Part B: Anchor Platform `amount_out` and expiry synchronisation
**Today.** A withdrawal rate lock (`withdrawal_quotes`, immutable, one per transaction) holds the agreed INR (`amount_inr`), the USDC to send, the memo and `expires_at`. The Anchor Platform transaction is **not** updated with them:
`amount_out` (the INR the customer will receive), the fee, and `user_action_required_by` (the payment deadline) are not written, so a wallet that reads those fields from SEP-24 (`GET /sep24/transaction`) sees the AP's own view, not the locked terms.
The business-server's own pages and the customer app read the quote directly and are correct. `patchTransaction` (`PATCH {PLATFORM_API}/transactions`, body `{records:[{transaction:{id,…}}]}`) exists; this AP version only updates `amount_in`/`amount_out` through it (not `amount_expected`).

**Verify live (record the raw JSON before and after):**
1. [ ] Start a withdrawal, confirm the rate lock (`POST /customer/withdraw/:id/confirm` or the webview button).
2. [ ] `GET {PLATFORM_API}/transactions/<id>` and `GET <anchor>/sep24/transaction?id=<id>`: compare `amount_in`, `amount_out`, `amount_fee`, `amount_expected`, `user_action_required_by`, `status`, `more_info_url` with the row in `nordstern.withdrawal_quotes` (`amount_usdc`, `amount_inr`, `expires_at`).
3. [ ] Confirm which fields a wallet (Lobstr/Vibrant/Freighter-based demo, and the SDK's `AnchorTransaction` model) actually displays or enforces.
4. [ ] Let a quote expire without payment: record the AP status (does the AP expire it, and when, relative to `expires_at`?) and what the SDK and the app show.
5. [ ] Pay late (after `expires_at`): the AP and our ledger must agree the payment is **flagged for review** and never paid at a repriced amount.
6. [ ] Pay exactly on time and confirm the observer matches memo + amount and moves the AP status forward as the SDK expects.

**Acceptance:** after a lock, the AP transaction exposes the locked INR as `amount_out` and the deadline as `user_action_required_by`, consistent to the second with `withdrawal_quotes`; an expired lock cannot be paid automatically on either side; the AP never shows a price different from the one the operator will pay.
**Work this implies (after the freeze, not started):** write `amount_out`/fee/`user_action_required_by` to the AP at lock time through the Platform API (idempotent, retried safely, failure leaves the lock in place and surfaces to the operator); decide the AP-side expiry policy so AP expiry never precedes `expires_at` + the 24 h late-payment scan window; add integration tests against the real AP image (the simulator in `packages/sdk/tools/sim.ts` cannot prove this).

## Part C: live Horizon and Cashfree
1. [ ] Horizon cursor walk: ingest the treasury account on testnet over more than one page and after a restart; assert no payment is skipped or duplicated and the `join=transactions` memo shape matches `toInbound()` (`treasury_inbound` has one row per operation).
2. [ ] Late payment older than 24 h is still discoverable (cursor ledger, not a time window).
3. [ ] Cashfree sandbox: `transfer_id` idempotency (send the same id twice: one transfer), the status lookup `GET /transfers?transfer_id=` for pending, success, failed and unknown ids, timeout/lost-response behaviour, and webhook signature verification where used.
4. [ ] A payout whose response is lost resolves through the status lookup, never by a blind re-send.

## Sign-off
Attach the evidence, then update the **Live-integration blockers** list in `docs/architecture/WithdrawalRateLock.md` and `docs/reference/Readiness.md`. Until every box is ticked the release stays blocked.
