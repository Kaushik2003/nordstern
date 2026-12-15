# Aggregator

The **registry and routing engine** for live anchors.

## What it is

An Express/TypeScript service (`nordstern-aggregator-service`, port **3005**) that holds a registry of live anchors plus a health / routing / quote engine and background workers. The Platform API registers each newly-live anchor here; wallets and integrators query it to discover a route and get a quote.

## Why it exists

Once there are many anchors, someone has to answer "which anchor should serve this INR→USDC request, and at what price?" The aggregator is that layer — a registry today, and the home for telemetry-ranked routing (success rate, speed, FX spread) and SEP-38 quote multiplexing as the platform grows.

## Run it independently

```bash
cd anchor-template/aggregator-service
npm install
npm run dev            # on :3005
```

Needs a Postgres reachable at `DATABASE_URL` with the `aggregatordb` schema.

## Required environment

| Variable | Purpose |
|---|---|
| `PORT` | Listen port (3005). |
| `DATABASE_URL` | Postgres `aggregatordb`. |

## Commands

| Command | Does |
|---|---|
| `npm run dev` | Dev server. |
| `npm run db:migrate` / `db:migrate:down` | `node-pg-migrate` on `aggregatordb`. |
| `npm run typecheck` | `tsc --noEmit`. |

## Endpoints

**Legacy (internal, shapes frozen for existing Nordstern apps):** `GET /anchors` · `POST /anchors` (**requires `x-service-secret`**) · `POST /quote` · `GET /quote/:id` · `POST /route` · `POST /transactions/start` (returns real SEP handoff endpoints for a wallet to drive) · `GET /capabilities` · `GET /health`. See [`infrastructure/docker/README.md`](../../infrastructure/docker/README.md) for the full curl flow.

**`/v1` (public read API, what `@nordstern/sdk` consumes; camelCase, decimal-string money, `{error:{code,message}}`, CORS + rate limited):**

| Route | Purpose |
|---|---|
| `GET /v1/anchors?asset=&rail=&region=` | Network-scoped anchors: `homeDomain`, `assets[{code,issuer}]`, `rails`, `available`, `stellarTomlUrl` |
| `GET /v1/anchors/:id` | One anchor |
| `GET /v1/capabilities` · `GET /v1/health` | Aggregate assets/rails · liveness |
| `POST /v1/quotes` | `{side:'buy'\|'sell', amount, fiat, asset:{code,issuer?}, rail, region?}` → ranked, **indicative** (`binding:false`) quotes. `buy`: `amount` is fiat; `sell`: `amount` is asset. |
| `GET /v1/quotes/:id` | A previously issued `/v1` quote (`expired` flag) |

Production exposes **only** `https://api.nordstern.live/aggregator/v1/*`. Registration and the legacy routes are never public. See DL-011.

## Environment (additions)

| Variable | Purpose |
|---|---|
| `AGGREGATOR_SERVICE_SECRET` | Shared secret for `POST /anchors` (platform-api sends it). Unset → registration disabled. Mainnet requires ≥32 chars. |
| `STELLAR_NETWORK` | `TESTNET` (default) or `PUBLIC`/`MAINNET`. Anchors on another network are refused/hidden. |
| `ALLOW_PRIVATE_ANCHOR_HOSTS` | `true` only for dev (Docker/localhost anchors). Ignored on mainnet. |
| `PUBLIC_CORS_ORIGINS`, `RATE_LIMIT_PER_MIN`, `TRUST_PROXY_HOPS` | `/v1` gateway tuning (defaults `*`, 120, 0). |

## Operations

- A newly registered anchor is not routable until the first health poll (≤15s) fills `treasury_capacity`.
- Outbound anchor fetches validate DNS once, then **pin the connection to the validated IPs** (TLS hostname verification unchanged) — no rebinding window.
- **Upgrading an existing registry (rows registered before DL-011):**
  1. Deploy this version (the migration is additive; it backfills `network` from this aggregator's `STELLAR_NETWORK` — an *assumption*, verified in step 2).
  2. `npx tsx scripts/registry-doctor.ts` — **dry run**. Lists stale `sep.<homeDomain>` domains it can prove are fixable and compares every row's declared `network` with the passphrase its `stellar.toml` really serves.
  3. `npx tsx scripts/registry-doctor.ts --apply` — renames only rows whose `sep.` host is unreachable **and** whose bare host serves a `stellar.toml` (audit-logged, idempotent). Network mismatches and unreachable anchors are reported (exit 1) and never auto-edited: re-register or suspend them by hand.
  - Alternative: re-register the anchor through platform-api (idempotent upsert) — it now sends the bare domain and `network`.
- **B6 live verification is PENDING.** `npx tsx scripts/probe-anchor.ts <anchorBaseUrl>` checks a provisioned anchor is browser/SDK-ready (stellar.toml, CORS incl. the duplicate-header trap, SEP-10 round trip via stellar-sdk `WebAuth`, SEP-24 `/info`). The probe is unit-tested against a fake SEP server but has **not yet been run against a real provisioned anchor**; do not treat anchors as browser-ready until it passes.
- **Quote limits** (asset units, applied to the SEP-24 asset amount — what the user receives on buy, sends on sell): the anchor's live `GET /api/quote` limits win, then the registration's `limits`. `limits.source` is `anchor | registry | unknown`; `unknown` means *nothing is declared* (not "unlimited") and the amount is not range-checked. Out of range for every eligible anchor → `422 amount_out_of_limits`.

## Tests

`npm test` — unit suites plus integration suites that run the real app + SQL against a Testcontainers Postgres (Docker required).

## Dependencies & interactions

Express · `pg`. Populated by the **Platform API** as anchors go live; queried by wallets/integrators; hands off to each anchor's real SEP endpoints (it holds no user key and never executes the transaction itself).
