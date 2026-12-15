# Testnet-only "simulated rails" waiver (CONDITIONAL, NOT IMPLEMENTED)

**Trigger:** only if DIDIT sandbox **or** Razorpay test credentials are not available by **Dec 14, 2026** (your approval of 2026-12-12). Until then the feature freeze holds and nothing here is built. This is the design I will execute on Dec 14 if the trigger fires, so that provisioning on Dec 15 is not delayed.

## Hard requirements
1. **Impossible to enable on mainnet**, by construction at every layer (below), each with a test.
2. **Simulated KYC, deposits and payouts are labelled everywhere**: customer app, operator console, SEP-24 interactive pages, receipts/exports, API responses, logs and documentation.
3. **The production launch requirements cannot be bypassed**: with the flag unset, nothing changes, and tests prove it.

## Design (smallest change that satisfies the requirements)
| Layer | Change |
|---|---|
| platform-api (`anchorInvitation.service.ts`, `env.ts`) | New env `ALLOW_SIMULATED_RAILS` (default `false`). `env.ts` **refuses to start** if it is `true` while `STELLAR_NETWORK` is not `TESTNET`, or while `NODE_ENV=production` and `ANCHOR_PUBLIC_SCHEME=https` with a non-testnet network. `resolveAdapters`/`redeem` accept missing DIDIT/Razorpay **only** when the flag is true **and** the network is testnet, and then set `rails: 'simulated'` (kyc/deposit/payout all `mock`). Otherwise the existing hard gate (real DIDIT + Razorpay) is unchanged |
| control-plane (`provision.ts`, `orchestrator.ts`) | Stores `rails` on the anchor; **refuses to provision `rails: simulated` when `IS_MAINNET`** (second, independent check); passes `SIMULATED_RAILS=true` to the anchor's containers, and only then |
| business-server (`config.ts`, `bootGuard.ts`, `adapters/index.ts`, `sep24.ts`) | `SIMULATED_RAILS` is read once. The existing mainnet boot guard already refuses mock KYC/deposit; add an explicit fatal if `SIMULATED_RAILS=true` on a mainnet configuration. The interactive pages (KYC, deposit, withdrawal, payout) render a visible "SIMULATED: no real identity check / money moves" strip, and payout/KYC records carry `simulated: true` |
| customer app + operator console | A permanent top banner "SIMULATED RAILS: testnet demo, no real identity verification and no real money" fed by the anchor's runtime brand/config (never a build flag); the console shows it on every page and on the transaction/KYC detail views |
| aggregator / registry | The registry entry carries `rails: simulated`; the SDK exposes it on `Anchor` so third-party apps can show or filter it |
| Docs | The anchor documentation and `DemoDeployment.md` state it; the banner text is identical everywhere |

## Tests that must pass (the "cannot be bypassed" proof)
1. Flag unset: redeem without Razorpay is refused, KYC is `didit`, behaviour identical to today (the existing tests stay green and are extended).
2. Flag true + mainnet network: platform-api **fails to start** (env test); control-plane refuses to provision (`IS_MAINNET`); business-server **fails to boot** (`assertMainnetBootConfig` with `SIMULATED_RAILS=true`).
3. Flag true + testnet: redeem succeeds without DIDIT/Razorpay and the anchor reports `rails: simulated`; the business-server has mock KYC/deposit/payout and the banner flag.
4. A mainnet anchor can never receive `rails: simulated` through the API even if the request body asks for it (body field ignored; only server config decides).
5. Rendered customer app and console show the banner when simulated and **never** when not (component tests); SEP-24 pages contain the label; API responses include `rails`.
6. The Gaian/QR-payment capability and passkey wallets remain testnet-only and unaffected.
Estimated effort: 0.5 to 1 day including tests; CI-equivalent re-run after.

## Decision record
Waiver built only if the Dec 14 trigger fires. If credentials arrive in time it is never built, and the platform's no-mock-rails rule stays exactly as is.
