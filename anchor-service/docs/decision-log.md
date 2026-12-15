# Decision Log

## DL-001 — Business Server Language: TypeScript (Node.js)
- **Decision:** TypeScript with Node.js for the Business Server
- **Alternatives:** Kotlin/Spring Boot, Java/Spring Boot
- **Why chosen:** Preference. The Anchor Platform callback API is a plain HTTP contract — any language works.
- **Tradeoffs:** No official TypeScript Anchor SDK. We implement the callback API contract manually using `@stellar/stellar-sdk` for Stellar operations.

## DL-002 — Container Strategy: Docker Compose
- **Decision:** Docker Compose for local orchestration
- **Alternatives:** Kubernetes (k3d/minikube)
- **Why chosen:** Official Anchor Platform approach. Single file, minimal setup friction, easy to reason about service boundaries.
- **Tradeoffs:** Not production-representative. Will need migration to k8s or similar for real deployment.

## DL-003 — Network: Stellar Testnet
- **Decision:** Stellar Testnet
- **Alternatives:** Futurenet
- **Why chosen:** Standard starting point. Free XLM via Friendbot, stable, wallets support it, resets quarterly.
- **Tradeoffs:** Resets every quarter — keypairs and assets are wiped. Never use testnet keys/assets for anything real.

## DL-004 — Asset Code: ANCH
- **Decision:** `ANCH` as the test asset code
- **Alternatives:** USDA, ANCHRUSD, TESTX
- **Why chosen:** Short (4 chars), memorable, clearly identifies this as our anchor's asset.
- **Tradeoffs:** Not a real stablecoin name. In production this would be something like USDC, KESH, etc.

## DL-005 — Multi-anchor isolation: one full stack per anchor
- **Decision:** Each anchor runs as its own isolated stack (dedicated Anchor Platform container + business-server container + subdomain + keys + asset + database). An operator owns many anchors, managed from a console.
- **Alternatives:** Shared multi-asset Anchor Platform with a tenant-aware business-server (logical tenancy).
- **Why chosen:** Physical isolation is the strongest boundary between anchors and keeps each business-server single-tenant (simpler). Chosen deliberately with the product owner.
- **Tradeoffs:** **Amends DL-002** — we now run a container-orchestration layer instead of a single static Compose file. Higher resource footprint; needs dynamic container management, cleanup, and a reverse proxy. Production still needs k8s (DL-002's concern stands).

## DL-006 — Orchestration via Docker Engine API + Traefik
- **Decision:** The control-plane provisions anchors by calling the Docker Engine API (`dockerode`, mounting `/var/run/docker.sock`); Traefik (docker provider) routes `<slug>.anchors.localhost` → the anchor's AP, with a higher-priority `/sep24/interactive` rule → its business-server.
- **Alternatives:** Compose-per-project (`docker compose -p`), full k8s operator now.
- **Why chosen:** Runs on a laptop with just Docker, integrates with the existing Compose base, and Traefik auto-discovers dynamic containers via labels.
- **Tradeoffs:** Docker-socket access is a privilege-escalation surface (documented, dev-only). Adding an asset requires a container lifecycle, not a hot reload — fine since each anchor is its own container.

## DL-007 — Secrets encrypted at rest (envelope encryption)
- **Decision:** Anchor secret seeds (and vendor creds) are stored AES-256-GCM-encrypted in `controldb`, keyed by a `MASTER_KEK` from env. Replaces the old plaintext `tenant_keypairs.secret_key` column.
- **Alternatives:** Plaintext (previous state), external KMS/HSM now.
- **Why chosen:** Removes a real liability with no new infra. KMS/HSM is the production upgrade path.
- **Tradeoffs:** Losing `MASTER_KEK` makes stored secrets unrecoverable — acceptable on testnet (re-provision).

## DL-008 — Per-anchor Anchor Platform config generated from templates
- **Decision:** The control-plane renders each anchor's `anchor-platform.yaml`, `stellar.toml`, and `assets.yaml` from templates (per-slug home domain, callback URL, database, asset) into a shared host dir bind-mounted into that anchor's AP container.
- **Why chosen:** One AP image, many anchors, each with correct SEP-1/10/24 config, without hand-editing files.
- **Tradeoffs:** Host-path/bind-mount coordination between sibling containers (`ANCHOR_CONFIG_HOST_ROOT`) is the most error-prone part.

## DL-009 — First real adapter: surepass KYC (sandbox)
- **Decision:** `KycProvider` gains a real `surepass` (sandbox) implementation behind the SEP-12 seam; mock stays the default. Other seams (payout/deposit/fee) remain mock this pass.
- **Why chosen:** Proves a real vendor end-to-end without moving money; India-relevant identity verification.
- **Tradeoffs:** Stores verification outcome only (no raw PAN/Aadhaar) — see COMPLIANCE Q5. Exact surepass endpoint/field mapping still to be confirmed against their docs; provider degrades gracefully if unreachable.

## DL-010 — PSP/banking credentials live in a SecretStore, never in the DB
- **Decision:** Razorpay/Cashfree/treasury (and future banking) credentials are stored in a dedicated **SecretStore**, not in any Postgres table — not even encrypted. The application DB (`platformdb.secret_refs`) holds only a *reference*: `{ anchorId, provider, secret_provider, secret_path, key_names[], timestamps }`. All access goes through one interface — `secretStore.put/get/rotate/delete` (+ masked `describe`) — so callers never learn where a secret physically lives.
- **Backend:** AWS Secrets Manager, one secret per anchor at `nordstern/{env}/anchor/{slug}` (exactly the convention `anchor-template/infra/terraform/secrets.tf` + the ESO `externalsecret.yaml` already use). `provider` namespaces a subset of keys within that per-anchor secret; the anchor is the least-privilege / IAM boundary. Locally the **same `@aws-sdk/client-secrets-manager`** points at **LocalStack** via `SECRETS_ENDPOINT` — one code path, dev↔prod parity. A `memory` backend exists for tests and is refused in production.
- **Prod path (already scaffolded):** IRSA-scoped IAM → AWS Secrets Manager → External Secrets Operator → k8s Secret → `envFrom` into the business-server. The provisioner injects at runtime locally; ESO injects in prod. Frontend never receives values; operators add/rotate/delete only and see masked placeholders.
- **Supersedes DL-007** for PSP/banking/treasury creds (envelope-encrypted-in-`controldb` was the interim; those creds now belong in the SecretStore). Control-plane Stellar seeds remain under DL-007 for now.
- **Why chosen:** So onboarding real businesses with real keys tomorrow needs zero redesign of secret handling. Optimizes for least privilege, K8s, and production parity.
- **Tradeoffs:** Requires LocalStack (Docker) for a faithful local run; the `memory` backend covers infra-less tests. Per-provider put/get is a read-modify-write of the shared per-anchor secret (fine at operator-action concurrency). Verified via `platform/api/scripts/verify-secretstore.ts`.

## DL-011 — Aggregator public `/v1` API + hardened registry (SDK groundwork)
- **Decision:** The aggregator keeps its legacy un-prefixed API **byte-for-byte compatible** for existing apps, and adds a separate public, versioned **read API at `/v1`** (camelCase, decimal-string money, issuer-qualified assets, `{error:{code,message}}`) for `@nordstern/sdk`. The registry write path (`POST /anchors`) becomes internal-only and authenticated, and registration is validated, because the SDK treats the registry as its trust root (Nordstern-provisioned anchors only).
- **Hardening:** (1) `x-service-secret` (`AGGREGATOR_SERVICE_SECRET`, constant-time compare, fails closed, mainnet refuses to boot without a strong one). (2) Registration validation — `domain` must be a bare public hostname; `api_url` must be https on a public hostname **or** exactly this anchor's own `business-server-<id>:3000` (the only internal name the provisioner emits); no credentials/IP literals/other internal names. (3) Every outbound fetch to an anchor-controlled URL goes through `safeFetch` (resolve → reject private/loopback/link-local/metadata → `redirect:'error'`). (4) Each anchor declares its `network`; mismatches are rejected at registration, filtered from routing/`/v1`, and the handoff refuses an anchor whose `stellar.toml` passphrase differs from the aggregator's. `ALLOW_PRIVATE_ANCHOR_HOSTS` is a dev-only opt-in and is ignored on mainnet.
- **Quotes (`/v1/quotes`):** decimal maths (bignumber.js), buy + sell, ranked list, rate taken from each anchor's own `GET /api/quote` (what that anchor will actually price with) with a flagged fallback. **Quotes are indicative (`binding:false`)** — the anchor's SEP-24 interactive page is the source of truth; binding quotes (SEP-38) are deferred.
- **Exposure:** production routes **only** `https://api.nordstern.live/aggregator/v1/*` (Traefik path-strip); legacy routes incl. registration stay internal.
- **Bug fixed on the way:** platform-api registered `sep.<homeDomain>`, a host that no longer exists (control-plane serves SEP on the bare home domain). Existing rows are remediated with `scripts/registry-doctor.ts` (see the aggregator README).
- **DNS rebinding closed:** `safeFetch` resolves once, rejects if *any* address is non-public, then connects through an undici Agent whose lookup is pinned to those addresses (URL hostname kept, so SNI/cert verification still run). Uses undici's own `fetch` (its Agent must match its own version).
- **Limits:** quotes enforce the anchor's live min/max (else the registration's), in asset units; `limits.source` makes unknowns explicit and `unknown` is never treated as unlimited.
- **Registry upgrade:** `scripts/registry-doctor.ts` (dry-run default) renames a stale `sep.` domain only with proof and verifies each row's `network` against its `stellar.toml`; mismatches are reported, never auto-edited.
- **Open:** B6 (browser/SEP compatibility of a *real* provisioned anchor) is unverified until `scripts/probe-anchor.ts` passes against one.
- **Tradeoffs / residual risk:** Rate limiting is in-memory per process. The `/v1` quote POST writes short-lived rows (cleaned by the existing worker), bounded by the rate limit.

## DL-012 — Reflector as a read-only price reference, never a price (R1–R3, R5–R8)
- **Decision:** Add an independent reference (Reflector FX + CEX/DEX oracles, read via free Soroban simulation) and a `PriceGuard` that compares it with the anchor's **own** rate. The reference is context: it never sets, replaces or falls back to a price, and the hardcoded ₹88.50 fallback is removed everywhere (feed outage → bounded last real value → explicit `unavailable`).
- **Guard semantics:** consulted only when a NEW order is minted or a withdrawal rate locked; existing orders are immune to oracle/feed outages. Unavailable/stale (> 10 min)/skewed → `degraded` → proceed. Advisory by default; `enforce` is opt-in and can only refuse to *start* an order on positive evidence from a fresh reference.
- **Mainnet data for testnet anchors** is permitted as a clearly labelled, read-only reference.
- **Audit:** reference price, timestamp, deviation, guard status and mode are stored on deposit orders and withdrawal quotes (additive columns). Mode/thresholds are operator-configurable (owner/admin, reasoned, audit-logged, bounded: `staleSec` ≤ 600).
- **Propagation:** the aggregator relays a strictly re-validated subset (and excludes anchors that are blocking new orders); the SDK validates again and never prices or ranks from it.
- **Rejected:** a `requireReference` option (it would turn an oracle outage into a deposit outage).

## DL-013 — Withdrawal rate lock, durable treasury ledger, payout idempotency (R4)
- **Decision:** A withdrawal's INR is fixed by an immutable quote created only on **explicit customer confirmation** (never by opening a page), valid for a configurable window (default 15 min). Timeliness is judged by **on-chain inclusion time**. Only an exact, on-time payment is paid automatically; everything else goes to operator review and is never repriced.
- **Treasury ledger:** inbound USDC is ingested from a DB-persisted Horizon cursor into a per-**operation** ledger and matched to quotes by memo with no age limit, so downtime, volume and late payments cannot be missed.
- **Payouts:** `PayoutProvider` is idempotent on the SEP-24 transaction id; ambiguous outcomes (timeout, lost response, 5xx, unclassified errors) park as `unknown` and are resolved by asking the PSP, never by re-sending.
- **Operator authority:** deciding a held payment or excess funds needs an owner/admin, a coded reason and a note, audit-logged atomically with the decision. Excess/duplicate funds are a separate ledger.
- **Open (live-integration blockers, with B6):** Anchor Platform `amount_out` / expiry synchronisation; live Horizon and Cashfree verification.

## DL-014 — Passkey smart wallets via Smart Account Kit + SEP-45 (testnet only)
- **Decision:** Customers can hold a passkey smart wallet (Soroban contract account) using Smart Account Kit (not the legacy Passkey Kit; Launchtube is retired). Login is SEP-45 on Anchor Platform **pinned to 5.0.1**; SEP-10 and classic wallets are unchanged. Scope: **deposits only**, testnet only. Contract-account withdrawals, Gaian payments (classic payer), mobile and mainnet are deferred.
- **Gas:** the official relayer proxy over the hosted OpenZeppelin testnet relayer, behind our authenticating gateway (ticket from a signed-in customer; trusted-IP, per-customer/IP/global limits). CORS is not authentication; the proxy's IP trust is spoofable off Cloudflare.
- **Settlement:** SAC transfer from the treasury; Soroban transactions cannot carry memos, so recovery is by pre-persisted transaction hash; undecodable/unconfirmed outcomes are never failures; exhausted attempts become `needs_review`. No fiat is taken unless the asset contract is deployed.
- **Recovery:** offline backup key in its own token-scoped rule (not the default rule).
- **Reset support:** vendored sha256-pinned WASM + `ensure.mjs`; SEP-45 advertised only if the web-auth contract is live.
- **Open:** shared wallet origin (recommend a dedicated `wallet.` origin + popup); contract-account withdrawals need a muxed-address memo redesign.


## DL-015 — International QR payments (Gaian): separate capability, testnet-only, durable order state
- **Decision:** "Pay abroad by QR" is its own capability (`business-server/src/qrpay`, tables `qr_payers`/`qr_payments`/`qr_payment_events`), not part of the INR anchor flow. Classic (G...) wallets only. Fenced to Stellar testnet + the provider sandbox (`assertTestnetOnly`); there is no flag for mainnet or the production host.
- **Provider seam:** `QrPayProvider` with a labelled mock (shaped like the live sandbox, with failure injection) and `GaianProvider` (server-side HMAC; credentials from env, redacted everywhere). Direct sandbox KYC only; DIDIT reuse is NOT assumed (needs Gaian partner approval).
- **Validation:** the provider-built XDR is hostile input: exact network-bound source, single USDC payment (pinned issuer), exact deposit address, exact 7-dp amount, exact text memo, fee cap, time bounds <= the provider's `expiresAt` with signing time left; re-validated on the signed XDR before submission and against the ledger before `verify`.
- **Expiry:** always the provider's `expiresAt` (observed ~180 s, not the documented 120 s); orders without enough time left are refused.
- **Ordering rules:** claim before the provider call (one claim per customer+quote); an ambiguous `placeOrder` is never retried and is recovered by reading the order list (rounded expiry + amount + currency + time window; one match adopted for tracking but not payable, none after the quote expired = not created, several = operator review); tx hash persisted before submission and ambiguity resolved by hash lookup, not resubmission; `verify` only after the ledger shows the exact payment (a failed verify is terminal at the provider).
- **Funds sent but not settled:** operator review with explicit "may not be recoverable, no refund promised" wording; Gaian has no refund API and none was observed.
- **Webhooks:** optional. Polling/reconciliation complete every lifecycle; real-order webhook deliveries were not observed in the sandbox.
- **Open:** G4-G7 (customer app, SDK, console, docs/CI hardening); production KYC and platform terms with Gaian; the sandbox's real-order webhooks.

## DL-016 — Visual system: original landing artwork, two-half transfer mark, branded QR codes
- **Decision:** Product screens use the two-half note (bank green, Stellar violet; a half inked only when that leg is confirmed). The seal and the new live prints are shared code in `packages/design-system/` and copied into each app by `sync.mjs`, because the apps build in separate Docker contexts. `sync.mjs --check` fails when a copy drifts.
- **Landing site:** keeps the team's original dotted artwork, guided phone tour and isometric map. `apps/landing/live/` adds motion, a corrected map and the test record on top of the untouched original (`docs/design/DESIGN.md`).
- **Pictures:** the team's own artwork on the landing site; CC0 museum prints on the sign-in screens, with sources in `docs/design/ART.md`.
- **QR codes:** drawn in the two inks from the same `qrcode` matrix; every code is decoded with jsQR before release. The test UPI page now tells people not to send real money, because the sandbox VPA is a real-format address.
- **Status words:** `on_hold` now shows customers "In review" instead of "Processing". The console's worker health comes from the withdrawal poller's last finished round, not a hard-coded value.
- **Open:** customer notifications on completion, an API request log and webhook delivery log for operators, and a public status page are not built.

## DL-017 — Two-half transfer mark removed (replaces that part of DL-016)
- **Decision:** The two-box mark is gone from every app, hosted page and list. Nobody could tell what it meant. Transfers state each side in words; an anchor without a logo shows its initial (`packages/design-system/mark/`, copied by `packages/design-system/sync.mjs`).
- **In its place:** drawings made with the landing map's isometric code (`packages/design-system/iso/`), always beside words that say the same thing.
- **Launch screen:** the anchor's logo or initial sits in an engraved certificate adapted from ThreeUI (MIT; `platform/shared-ui/THIRD_PARTY_NOTICES.md`).
