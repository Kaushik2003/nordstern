# Release-readiness review and deployment plan

Scope: everything on `feat/sdk-m0-aggregator-hardening` since `main` (about 60 local commits, never pushed): price guard + withdrawal rate lock + treasury ledger, aggregator/SDK hardening,
Anchor Platform 5.0.1 + SEP-45 passkey smart wallets (testnet), deposit refund/delivery exclusivity, and the Gaian international QR payments capability (testnet). Feature freeze is in force.
Status date: 2026-12-12. Nothing here has been pushed, published or deployed.

## 1. Verdict

| Target | Verdict |
|---|---|
| **Hackathon testnet deployment** | **Ready once the 6 items in section 7 are done** (all are operational or yours: rotate credentials, clean history, bring up the testnet dependencies, one manual UI check). No code blocker remains. |
| **Production release** | **Not ready.** Open: B6, Anchor Platform `amount_out`/expiry sync, live Horizon and Cashfree verification, Gaian production terms and KYC approval, smart-wallet audit, legal items (section 8). |

## 2. What was run (clean checkout)

A clean export of the branch (`git archive`, no `node_modules`, no `.env`), each project installed with `npm ci` and run the way `.github/workflows/ci.yml` does:

| Check | Result |
|---|---|
| Build / typecheck: platform-api, control-plane, aggregator, SDK, business-server, anchor-client, console, landing, docs | all pass |
| Tests: aggregator, SDK, business-server (Testcontainers Postgres) | all pass |
| Tests: platform-api | **failed once, reproducibly** in the clean checkout (see 3.1), fixed and re-verified with an empty environment (`env -i`) |
| Generated-copy drift checks (SEP-45, QR validator), Gaian tooling tests, relayer gateway tests | pass |
| Platform consoles typecheck, SDK example build + typecheck | pass |
| Default customer-app build | passes and contains no test-wallet hook (see 3.4) |

Totals on the working tree: business-server 512 tests (incl. 16 new auth-wiring tests), SDK 386, platform-api 48, aggregator 140 (all passing). One business-server test failed once while three heavy builds ran in parallel and passed on every clean rerun (3 times); it was not identified and is tracked as an open item (section 8).

## 3. Findings and what was done

### 3.1 Regression found and fixed: platform-api unit suite needed the process environment
`customer.service.ts` imported the validated env at module load, so `customer.wallets.test.ts` failed to load without `DATABASE_URL` etc. It passed locally only because a git-ignored `.env` exists. Fixed (env is read lazily) and `platform/api` was added to the CI test matrix so this cannot recur unseen. Verified in a fresh export with an empty environment.

### 3.2 Personal files committed by mistake (privacy), plus history facts
- `CCU-ND.pdf` (a travel itinerary) and `image.png_202607040131.jpeg` were swept into the commit `0aefd4f` by a `git add -A` of mine. Only the JPEG is in **already-pushed** history (`2ee1a1a`, `764c04c`, July 6; verified against `origin/main`: it is publicly accessible). The PDF was **never pushed** (0 pushed commits touch it). The two `.zshrc` files are also in pushed history.
- **Done (non-destructive):** a new local branch `release-candidate-clean` holds the same commits with both files removed from every one of them (tree identical to the working branch minus those two files; verified). The working branch is untouched.
- **Your decision:** push `release-candidate-clean`, not the working branch. Purging the two files from the *already-public* July history needs a force-push of `main` and is yours to decide.
- 30 absolute local-path links in 9 docs files exposed the local username; they are now relative links.

### 3.3 Secret and sensitive-data scan of the full Git history (291 commits, 803k diff lines)
- No current `.env` value (Gaian sandbox/production keys, throwaway wallet secret) appears anywhere in history.
- No `.env`, state file, findings file, key store or wallet secret was ever tracked (only `.env.example` files). The wallet/identity state files are git-ignored.
- Stellar-seed pattern hits: 115 added lines in 4 commits: SEP specification examples (`docs/ecosystem`), a test string, and **two seeds in the compat harness `compose.yml`**. Both exist on testnet only and not on mainnet (checked against Horizon): disposable. (A first check of the current tree wrongly reported them gone because `git grep` does not support `\b`; they were still in `compose.yml`. They are now removed: the harness reads them from `.env.testnet`, and the tree has no seed outside the SEP spec examples and one invalid test string.)
- Other hits are placeholders: demo API-key strings seeded by the first migration (removed by the next one), test secrets in unit tests, the upstream Anchor Platform test keys (`kafka.key`, `secret_key.txt`) from the old vendored clone.
- Synthetic KYC only (`SBX…` ids, example.com emails); no real personal KYC data.
- **Pre-existing, already public:** 34 build-cache objects (`.next/cache` webpack packs, ~150 MB) in `origin/main` history. Scanned: no secrets. Repository bloat only; purge with `git filter-repo` if size matters (force-push, your decision).
- Required regardless: **rotate** both Gaian key pairs and the throwaway-wallet secrets (they were displayed in screenshots / are on this machine). You said you will.

### 3.4 The test-only wallet hook cannot be enabled in a production build
Finding: with the flag unset the hook was still present in the shipped JS (read at runtime from an empty `process.env`). Hardened (commit `0197921`):
- `next.config.ts` always defines `NEXT_PUBLIC_E2E_WALLET`: `''` unless exactly `testnet`; any other value fails the build, and `testnet` on a mainnet build fails the build.
- Verified by building: default build ships **zero** references to the hook (compiled out); the flagged testnet build contains it; flagged mainnet and invalid-value builds abort.
- The Dockerfile declares no `ARG` for it, so an image build cannot enable it.
- CI now fails if `__NS_E2E_WALLET__` appears in the default customer-app build.
- Even in a flagged build the hook is inert on mainnet (runtime check) and only exposes a signer that the harness controls.

### 3.5 Security audit of the diff
Checked and fine: every QR-payment route (customer and operator, 15 routes) refuses anonymous callers, tested through the **real** app wiring and with forged cookies/tokens; SQL is parameterised (the one dynamic `UPDATE` only interpolates a fixed column whitelist); the provider host is pinned to the sandbox and mainnet/issuer/passphrase are fenced; credentials, signatures and KYC data never reach logs, errors or responses (tested); request logging records no bodies; no CORS is enabled (same-origin proxy); customer isolation tested; the 409/ambiguity paths never guess.
Recommendations (not blockers for testnet, listed in section 8): per-customer throttling of `/customer/pay/parse` and `/refresh` (each can call the provider); the local-auth cookie is `secure:false` outside production-mode proxies (pre-existing); single-approver review decisions.

### 3.6 Passkey wallet transaction tracking: **resolved**
Cause: passkey wallets were never linked to a customer profile, so the customer's transaction scope was empty (404). Fix: network-verified ownership proof for contract accounts, then link. Verified:
- live on testnet with a real passkey wallet against a **real platform-api and database** (this review): the customer app's own guard accepted the server-issued challenge and rejected another wallet's; the wallet's authorisation was accepted by the network; the row was stored as `contract_auth`; the internal wallet list used for transaction scoping returned the address; a replay was refused (400); a second customer could not claim the wallet (409);
- the business-server matches AP 5.x `web_auth_account`; tested (proven wallet sees its deposits, unproven sees nothing).
Not covered by an automated browser run: the customer-app UI glue (`ensureContractWalletLinked` after SEP-45 login). It is exercised by typecheck/build and by the guard run above; do one manual passkey buy before the demo (section 7).

### 3.7 Database migrations
Applied on a real Postgres starting from the **`main` schema with data in it**, then upgraded to HEAD:
- business-server (`1720200000000` … `1720800000000`): upgrades cleanly (125 new columns/tables, none removed or retyped), pre-existing rows intact, re-running `up` is a no-op, `down` x6 and `up` again works. `down` intentionally **keeps** two additive columns on `withdrawal_payouts` (`idempotency_key`, `provider_checked_at`): dropping them on a rollback would destroy in-flight payout idempotency keys.
- aggregator (`1719900000000`, `1720000000000`): upgrade, no-op re-run, down/up pass.
- platform-api (drizzle `0007_contract_wallet_proof`): applies over data; an **old-code** insert (no new columns) still works against the new schema (additive: one enum value, two nullable/defaulted columns). Drizzle has no `down`.
Ordering is strictly increasing in every project; the business-server migrates on boot under node-pg-migrate's advisory lock (safe with several instances).
**Backward compatibility:** every change is additive, so the previous images keep running against the migrated schema. This makes "roll the code back, leave the schema" the safe rollback.
**Caveat:** the dev compose applies the platform schema with `drizzle-kit push`, not `migrate`. Use one mechanism per environment (production: `drizzle-kit migrate`, the reviewed SQL); do not mix them on one database.

## 4. Deployment runbook (ordered)

Applies to a **testnet** environment (hackathon). Production differs only where marked.

### 4.0 Before anything
1. Branch to deploy: `release-candidate-clean` (not the working branch). Tag it. CI green on that commit.
2. Credentials rotated by you (Gaian sandbox pair, any shared keys); the new values go only into the environment/secret store.
3. **Backups** (restorable, see `docs/runbooks/Recovery.md`): `pg_dump -Fc` of platform DB, control DB, aggregator DB and **every per-anchor DB** (schema `nordstern` plus the AP's `public`); copy the anchor config directory and `.env.base`. Record the running image digests.
4. Testnet dependencies: `node infrastructure/testnet-contracts/check.mjs` (contract set live; re-run `ensure.mjs` after a testnet reset); `stellar/anchor-platform:5.0.1` pullable; relayer upstream reachable; a **funded** testnet account for `WALLET_PROOF_SIM_ACCOUNT`.

### 4.1 Services and environment
| Service | New or changed environment (defaults in code) |
|---|---|
| platform-api | `WALLET_PROOF_SIM_ACCOUNT` (any existing testnet account; unset = passkey linking unavailable), `SOROBAN_RPC_URL`, `STELLAR_NETWORK=TESTNET`, `AGGREGATOR_SERVICE_SECRET` |
| aggregator | `STELLAR_NETWORK`, `AGGREGATOR_SERVICE_SECRET`, `ALLOW_PRIVATE_ANCHOR_HOSTS` (dev only), `PUBLIC_CORS_ORIGINS`, `RATE_LIMIT_PER_MIN`, `TRUST_PROXY_HOPS`, `SUPPORTED_FIAT` |
| control-plane | `AP_IMAGE` (default `stellar/anchor-platform:5.0.1`), `SEP45_WEB_AUTH_CONTRACT_ID`, `SOROBAN_RPC_URL` |
| platform-api / founder-console / admin-console | `COOKIE_SECURE=true` (**required**: the API refuses to start with `ANCHOR_PUBLIC_SCHEME=https` or `NODE_ENV=production` otherwise), `COOKIE_DOMAIN` (empty = host-only cookies), `ANCHOR_PUBLIC_SCHEME=https`, `ANCHOR_DOMAIN_SUFFIX` |
| business-server (per anchor) | price guard: `PRICE_GUARD_MODE` (default `advisory`), `PRICE_GUARD_*_BPS`, `PRICE_GUARD_STALE_SEC`, `REFLECTOR_*`; rate lock: `WITHDRAWAL_QUOTE_WINDOW_SEC` (900), `TREASURY_SCAN_LOOKBACK_DAYS` (30); passkey: `SOROBAN_RPC_URL`, `RELAYER_GATEWAY_URL`, `RELAYER_TICKET_SECRET` (same value as the gateway); payouts: `CASHFREE_TIMEOUT_MS`; **QR payments:** `QRPAY_ENABLED=true`, `QRPAY_PROVIDER=gaian`, `GAIAN_SANDBOX_API_KEY`, `GAIAN_SANDBOX_SECRET_KEY`, optional rate limits `QRPAY_RL_PARSE_PER_MIN` (10), `QRPAY_RL_CREATE_PER_MIN` (6), `QRPAY_RL_REFRESH_PER_MIN` (40), `QRPAY_RL_SUBMIT_PER_MIN` (10), `QRPAY_RL_READ_PER_MIN` (120), `QRPAY_RL_CUSTOMER_PROVIDER_PER_MIN` (40), `QRPAY_PROVIDER_READS_PER_MIN` (50) and `QRPAY_PROVIDER_WRITES_PER_MIN` (30): the **shared** Postgres allowance for provider calls per credential, across all instances and the background reconciler; `QRPAY_CREDENTIAL_SHARERS` (1): set to the number of separate databases/anchors that use the same Gaian credential (each gets an equal share), `QRPAY_MIN_SIGNING_SEC` (45), `QRPAY_MIN_SUBMIT_SEC` (10), `QRPAY_MAX_PAYMENT_USDC` (25), `QRPAY_MAX_FEE_STROOPS` (10000), `QRPAY_MAX_ORDERS_PER_MIN` (3), `QRPAY_DEPOSIT_ADDRESSES` |
| anchor-client (build) | `NEXT_PUBLIC_WEBAUTHN_VERIFIER`, `NEXT_PUBLIC_SMART_ACCOUNT_WASM`, `NEXT_PUBLIC_SOROBAN_RPC_URL`; **never** `NEXT_PUBLIC_E2E_WALLET` |
| relayer gateway | `RELAYER_TICKET_SECRET`, `ALLOWED_ORIGINS`, `RELAYER_UPSTREAM`, `GATEWAY_PORT`, `GATEWAY_MODE=ticket` (not `open`) |

Secrets come from the environment or secret store only, never the repo or the image.

### 4.2 Order
1. **Aggregator** (migrations `1719900000000`, `1720000000000` on its DB). Verify: `GET /v1/anchors` and a quote request return `unavailable` (not a made-up rate) for an anchor without a live rate.
2. **platform-api**: apply `drizzle/0007` with `drizzle-kit migrate` (or the compose `platform-migrate` step in dev), then start the new image. Verify: customer sign-in works; `POST /api/v1/customer/wallets/contract-challenge` returns an entry for a `C…` address when `WALLET_PROOF_SIM_ACCOUNT` is set, 400 when unset.
3. **control-plane**: new image (pins Anchor Platform 5.0.1; SEP-45 advertised only if the web-auth contract is live). Existing anchors keep running their old containers.
4. **Relayer proxy + gateway** (`infrastructure/relayer`): start the proxy on localhost/private only, then the gateway in `ticket` mode. Verify: no ticket → 401; a business-server ticket → relayed.
5. **Per anchor**: provision a **fresh testnet anchor** from the new images (decision: existing anchors and their data are left untouched; see `OperationalChecklist.md`). The business-server image: business-server image with the environment above. It runs its migrations at start (`1720200000000` … `1720800000000`). Verify: log shows the migrations and `qrpay worker started`; `GET /health`; `GET /admin/qrpay/health` (operator session) shows `network: testnet`; anonymous calls to `/customer/pay/*` and `/admin/qrpay/*` return 401.
6. **Customer app** and **console** images. Verify: Buy/Sell unchanged; **Pay abroad** page loads; console has **QR payments**.
7. **Smoke tests** (in this order, testnet):
   - INR flows: `node anchor-service/scripts/test-deposit.mjs` and `test-withdrawal.mjs`.
   - Passkey: create a passkey wallet, buy to it, confirm the deposit appears under Activity (this is the manual check for the tracking fix).
   - Pay abroad: sandbox identity, scan the documented Vietnam sample QR from a payer wallet that is **not** a Vietnamese national, approve, watch it reach *completed*; confirm the review queue is empty.
   - Optional automated: `demo/local/gaian/run.sh` (15 checks, ~8 minutes; needs Gaian sandbox keys in the environment).

### 4.3 Rollback
- Kill switches (no deploy): `QRPAY_ENABLED=false` (capability disappears, routes 404, worker stops); unset `WALLET_PROOF_SIM_ACCOUNT` (passkey linking off); `PRICE_GUARD_MODE=advisory`; gateway to reject (rotate `RELAYER_TICKET_SECRET`).
- Code rollback: redeploy the previous image digests. The schema is additive, so older images run unchanged against it. Do **not** run `down` in production; the business-server `down` exists for development and keeps the payout idempotency columns by design.
- Data rollback (only if corruption is suspected): restore the pre-deploy `pg_dump`s, then redeploy the previous images.
- In-flight QR payments at rollback time: the new tables are untouched by old code; re-enable and the worker resumes from Postgres.

## 5. Verification matrix after deploy
`GET /admin/qrpay/health`: counts by state, review = 0, stuck = 0, last reconciliation recent. Console QR payments mirrors it. Business-server logs: no `reconcile step failed` bursts. Anchor Platform logs: SEP-10 and SEP-45 login both succeed.

## 6. Hackathon testnet blockers (must be true to demo)
| # | Item | Owner |
|---|---|---|
| H1 | Rotate the Gaian sandbox key pair (and anything shown in screenshots) | you |
| H2 | Push `release-candidate-clean`, not the working branch (removes the two personal files from the new commits); decide about the July history | you |
| H3 | Testnet contract set live (`check.mjs`), AP 5.0.1 image, relayer upstream reachable | ops |
| H4 | Funded `WALLET_PROOF_SIM_ACCOUNT`; Gaian sandbox keys in the business-server environment; a payer wallet holding testnet USDC and a non-VN nationality for the identity form | ops |
| H5 | Provision a **fresh** testnet anchor from the new images (existing anchors are left alone) | ops |
| H6 | One manual passkey buy + one Pay-abroad run on the deployed stack (UI glue not covered by the automated browser runs) | ops |
Hackathon rules in your notes (Stellar Passport + GitHub for every member, public repo) are outside the code.
Not needed for the hackathon: production Gaian access, real money, mainnet, B6 and the AP synchronisation (they affect wallets that read AP-held amounts and a production-grade claim, not the demo path).

## 7. Production release blockers
1. **B6**: the SDK verified against a real provisioned testnet anchor (`docs/runbooks/B6-LiveIntegration.md`).
2. **Anchor Platform `amount_out` / expiry synchronisation** (same checklist, part B). Not implemented (feature freeze): the locked INR and `expires_at` are held in `withdrawal_quotes` and are not written to the AP transaction.
3. **Live Horizon and Cashfree verification** (cursor walk, `join=transactions` shape; Cashfree `transfer_id` idempotency and status lookups): exercised only against faithful fakes.
4. **Gaian production**: written terms for a platform brokering for its own customers, provider-hosted KYC and any reuse of DIDIT results (partner approval), a reviewed change removing the sandbox fence, mainnet issuer, spend caps (account cap USD 4,000 until KYB).
5. **Smart wallets**: unaudited Smart Account Kit and contracts, relayer sponsorship, shared wallet origin (portability) are all unresolved; testnet-only by design.
6. **Legal and compliance** questions in `docs/reference/Compliance.md` (custody, VDA/FIU, banking model, KYC ownership).
7. Operational: credential rotation and a production secret store; 4-eyes approval for review decisions; per-customer throttling of provider-calling routes; alerting on review/stuck counts; the unidentified once-seen flaky business-server test; history cleanup decisions in 3.2/3.3.

## 8. Open items (none block the hackathon)
Webhook deliveries for real Gaian orders were not observed (optional by design); overpayment and non-Vietnam corridors unverified; no provider refund was ever observed (funds that fail after leaving the wallet may be unrecoverable, and the product says so).
