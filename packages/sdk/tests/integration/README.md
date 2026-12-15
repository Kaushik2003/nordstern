# Real-testnet integration tests (S7) and the B6 checklist

> **B6 is NOT done until every box below is ticked against a real provisioned testnet anchor.**
> Passing `npm run test:integration:sim` proves SDK ↔ HTTP plumbing against a loopback **simulator**
> (`tools/sim.ts`). It says nothing about a real Anchor Platform, real Traefik/CORS, or real Horizon.

## Two ways to run

| Command | Target | What it proves |
|---|---|---|
| `npm run test:integration:sim` | loopback dev simulator | SDK over real sockets: CORS headers, redirects, timeouts, auth, deposit+trustline, withdrawal payment, recovery. **Not B6.** |
| `NORDSTERN_AGGREGATOR_URL=… NORDSTERN_ANCHOR_ID=… npm run test:integration` | your deployed testnet stack | The non-interactive half of **B6** (suites 01–03). Fails loudly if unconfigured. |

Environment (see `_env.ts`): `NORDSTERN_AGGREGATOR_URL`, `NORDSTERN_ANCHOR_ID` (required); `NORDSTERN_HORIZON_URL`,
`NORDSTERN_ALLOW_INSECURE_HTTP=1`, `NORDSTERN_RAIL`, `NORDSTERN_BUY_INR`, `NORDSTERN_SELL_ASSET`, `NORDSTERN_TEST_SECRET` (testnet only).
Observations are written to `tests/integration/b6-report.json` (git-ignored, stamped with its target and whether it came from the simulator).

## Checklist — run in this order against the real testnet anchor

1. **Anchor probe** (browser/SEP readiness): `cd anchor-template/aggregator-service && npx tsx scripts/probe-anchor.ts https://<anchor-host>`  — expect all PASS.
2. **Registry**: `npx tsx scripts/registry-doctor.ts` (dry run) — no stale `sep.` domains, no network mismatches.
3. **Suites 01–03** `npm run test:integration` — expect all pass; read `b6-report.json`.
4. **Interactive withdrawal, by hand**
   `npm run live -- withdraw-start 10` → open the URL, finish the anchor's KYC/payout form →
   `npm run live -- status <id> --watch` until `pending_user_transfer_start` →
   `npm run live -- withdraw-pay <id>` (review the full summary: destination, amount, **issuer**, memo, fee, network; type `y`) →
   watch to `completed`.
5. **Interactive deposit, by hand**: `npm run live -- deposit-start 10` → finish the flow → if `pending_trust`: `npm run live -- trust` → watch to `completed`.
6. **Gated automated payment** (optional, moves testnet funds):
   `NORDSTERN_E2E_WITHDRAWAL_TX=<id> NORDSTERN_ALLOW_PAYMENT=1 NORDSTERN_TEST_SECRET=S… npm run test:integration` (suite 04).
7. **Crash recovery drill**: during step 4 kill the process right after `(recorded <hash> …)` is printed, re-run `withdraw-pay <id>` — it must recover the earlier record and refuse to pay twice.

## Assumptions that only a real anchor can confirm

| # | Assumption in the SDK | Verified by | If it fails |
|---|---|---|---|
| 1 | The interactive URL is on the anchor's own host (`homeDomain`) | suite 03 | Investigate the anchor's `sep24.interactive_url.base_url`; **do not** relax the host check |
| 2 | `GET {TRANSFER_SERVER_SEP0024}/transaction?id=` is served | suite 03 | Check AP routing; the SDK follows SEP-24 |
| 3 | Transaction amounts are **strings** (SEP-24 3.8.0), `to`/`from` hold Stellar addresses | suite 03 / step 4 | `anchor-client` reads object-shaped amounts and `destination_account`: find out which is true on the real AP and fix the wrong side |
| 4 | A new transaction starts as `incomplete` | suite 03 | Inspect the status the AP actually returns |
| 5 | `stellar.toml` is CORS-open and `WEB_AUTH_ENDPOINT` / `TRANSFER_SERVER_SEP0024` are on `homeDomain` | suite 02 + probe | Fix anchor provisioning (Traefik/AP config), not the SDK |
| 6 | SEP-10: challenge has exactly `<home> auth` + `web_auth_domain` ops; `home_domain` = bare host; `web_auth_domain` = endpoint host (incl. port) | suite 02 | **Never** weaken `validateChallenge`; compare against the AP's actual challenge and fix the cause |
| 7 | The AP's JWT `sub` is the account (or `account:memo`) and has `exp` | suite 02 | Investigate the AP's SEP-10 token settings |
| 8 | After the user's on-chain payment, the AP moves the withdrawal on (matching memo + amount) | step 4 | Check the observer / memo handling |
| 9 | The registry lists the asset **with its issuer** (`assetIssuer`) | suite 01 | Re-register the anchor (platform-api sends it) |
| 10 | Public Horizon testnet is reachable from the test machine and the account/trustline checks match reality | steps 4–5 | Set `NORDSTERN_HORIZON_URL` |
