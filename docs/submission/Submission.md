# NordStern: hackathon submission answers (Build Your Bridge)

Copy these into the form. Every claim here is backed by something in the repository or by `EVIDENCE.md`. Where the public hackathon page does not state a rule, we say so instead of claiming it is satisfied.

## Project title
**NordStern**

## One-line pitch
Infrastructure that lets any business become a Stellar anchor in minutes, plus one safe TypeScript SDK that lets any app discover anchors, compare quotes and move money through them, with oracle price safeguards, gasless passkey wallets and international QR payments.

## Short description (about 300 characters)
NordStern provisions a full Stellar anchor (Anchor Platform, business server, customer app, operator console) per business, and ships `@nordstern/sdk` to discover and use those anchors. New: Reflector price guard, Smart Account Kit passkey wallets with SEP-45, and Gaian QR payments. Stellar testnet.

## Tracks and ecosystem tools
- Track: **Build Your Bridge** (anchor provisioning, the SDK and the aggregator).
- Ecosystem tools combined: **Reflector** and **Smart Wallets (Smart Account Kit)**, plus **Gaian**. We use `stellar/smart-account-kit`; the hackathon page links kalepail/passkey-kit, so we do not claim Passkey Kit by name and note that Smart Account Kit is the official `stellar/smart-account-kit`.

## Problem statement
An anchor is the on and off ramp between a local currency and Stellar assets. Running one means SEP servers (SEP-1, 10, 12, 24, 45), KYC, payment rails, treasury and reconciliation, and an operator console. Every business that wants to be an anchor rebuilds the same stack, and the Anchor Platform alone is a protocol server, not a business. On the other side, wallets and apps have no uniform, safe way to discover anchors, compare what they will really receive, or move money through them. A mistake costs real money: a wrong issuer, a wrong memo, a rate that quietly drifts, a payment that is retried twice.

## Solution
1. **Anchor-as-a-service.** One platform provisions an isolated anchor per business: its own keys, asset, database, Anchor Platform 5.0.1, business server (the money runtime), white-labelled customer app and operator console, registered in a shared aggregator.
2. **`@nordstern/sdk`.** Discover anchors, compare indicative quotes ranked by what you net-receive, authenticate with SEP-10 or SEP-45, run SEP-24 deposits and withdrawals, track transactions and recover from crashes. Every response is validated, and every payment is built and checked locally before a wallet signs.
3. **Reflector price safeguards.** An independent oracle reference guards quotes and withdrawal rate locks. It never sets a price; it warns, or in enforce mode refuses to start one new order, and a missing or stale reference can never block or reprice anyone.
4. **Smart Account Kit passkey wallets.** Seedless Soroban smart wallets with sponsored (gasless) creation, SEP-45 login, deposits at a contract address, a backup signer and recovery.
5. **Gaian QR payments.** Scan a foreign QR code, see the exact USDC and payment window, approve once; Gaian pays the recipient. The flow is built to never lose track of money.

## Technical implementation
- **Provisioning:** `anchor-service/control-plane` generates keys, creates the asset, renders the Anchor Platform config (`config-gen.ts`, including SEP-45), and starts containers; `platform/*` holds the founder and admin consoles and the launch gate that refuses mock rails.
- **Business server** (`anchor-template/business-server`, TypeScript, Postgres): claims before provider calls, persists transaction hashes before submit, resolves ambiguous outcomes by reading (never by retrying), conditional state transitions, leases for several instances, a shared provider-call budget.
- **Reflector** (`src/reflector`): read-only Soroban simulation of Reflector's fiat and CEX/DEX oracles, contract validation, freshness limit (10 minutes), deviation, depeg and jump checks, advisory and enforce modes, an audit trail.
- **SDK** (`packages/sdk`): zod-validated responses, issuer-qualified assets, decimal-string money, strict SEP-10 and SEP-45 validation, locally built payments, idempotent and crash-recoverable payment flow.
- **Smart wallets:** Smart Account Kit with a relayer gateway (HMAC tickets, rate limits) in front of the official relayer proxy; SEP-45 against Anchor Platform 5.0.1 in RPC mode; a wallet-ownership proof verified by the network before a wallet is linked to a profile.
- **Gaian:** HMAC client, a hostile-transaction validator duplicated in the server, the customer app and the SDK (drift-checked in CI), durable order state machine, operator review queue, a live browser-to-settlement test against the Gaian sandbox and Stellar testnet.
- **Tests:** SEE `FinalVerification.md` for the exact counts from a clean export of the final commit.

## How we use the Stellar ecosystem
| Tool | Where and how |
|---|---|
| Stellar Anchor Platform 5.0.1 | SEP-1, 10, 12, 24 and 45 per anchor; config generated by our provisioner |
| Soroban | Smart-wallet contracts, the SEP-45 `web_auth` verifier, Stellar Asset Contract transfers to contract accounts, Reflector reads |
| **Reflector** | Independent INR/USD and USDC/USD reference for the price guard; shown live in the demo |
| **Smart Account Kit** | Passkey smart wallets, SEP-45 login, gasless creation through the relayer, backup signer and recovery |
| **Gaian** | International QR payments, live against the sandbox with real testnet USDC |
| Stellar SDK, Horizon, Friendbot | Everywhere |

## Innovation and differentiation
- One stack that combines anchor provisioning, a safety-first client SDK and a money runtime built around "never lose track of funds" (claim-then-call, hash-before-submit, read-never-retry).
- A price oracle used as a **guardrail, not a price source**, with explicit safe-failure rules (stale or missing reference cannot block or reprice anyone) and rate locks that survive oracle outages.
- Hostile-provider assumptions applied end to end: the same transaction validator runs in the server, the app and the SDK, so no single layer is trusted.
- Smart wallets with a real recovery story (offline, token-scoped backup signer) and a network-verified wallet-link proof.
- Honest failure language: if funds leave a wallet and the provider fails, the product says they may not be recoverable and routes it to an audited review.

## Impact and use cases
- Fintechs, wallets and exchanges that want a compliant INR to USDC ramp without building the stack.
- App developers who want to offer ramps from any anchor with one audited SDK instead of integrating each anchor's quirks.
- Cross-border users who can pay a local QR code abroad from a Stellar wallet.

## What is new compared with the previous NordStern version
Honest disclosure about project history: the repository history begins in **June 2026**. The previous version (June to July, about 232 commits) was the platform: founder and admin consoles, the control-plane provisioner, per-anchor Anchor Platform stacks, the customer app and operator console, mock and real-rail adapters. The page we read does not say whether a project that existed before the building period (Dec 8 to 20) is eligible; we disclose it so judges can decide.

Built during the building period (Dec 8 onward; verify with `git log --since=2026-12-08`):
- `@nordstern/sdk` (S1 to S7), its example app, docs, and the aggregator's authenticated registry and public `/v1` API.
- Reflector integration: read-only reader, price guard, withdrawal rate lock with on-chain timeliness, treasury ledger, operator console pages.
- Smart Account Kit passkey wallets, SEP-45, sponsored creation (relayer gateway), contract-account deposits, recovery, wallet-link proof; Anchor Platform pinned to 5.0.1.
- Gaian QR payments end to end (customer app, SDK client, operator console), CI, and the live sandbox tests.
- The reproducible local demo (`demo/local`), architecture diagrams and this submission package.

## Future roadmap
Production gates already tracked in `docs/runbooks/ReleaseReadiness.md`: live Cashfree and Horizon verification, Anchor Platform amount and expiry synchronisation for rate locks, Gaian production terms, an independent audit of the smart-wallet configuration, mainnet launch with counsel-approved custody and compliance model. After that: more anchors and corridors on the aggregator, SEP-31/38 coverage, a published SDK.

## Links
- Repository: https://github.com/manovHacksaw/nordstern
- Documentation (in repo): `README.md`, `docs/submission/`, `demo/local/README.md`, `packages/sdk/README.md`, `apps/docs/content/docs/`
- Project website: https://www.nordstern.live
- Hosted testnet platform: it ran on AWS (Sydney) and is **switched off to save costs**. The demo video shows it running: https://www.youtube.com/watch?v=4VGmBY0EjHY
- Demo video: https://www.youtube.com/watch?v=4VGmBY0EjHY

## What is real and what is simulated (be precise)
- **Live testnet integrations (real):** Stellar testnet transactions, Soroban contracts and smart wallets, SEP-45, Anchor Platform 5.0.1, Reflector oracle reads (read-only reads of Reflector's mainnet contracts, nothing submitted; the testnet fiat oracle has no INR feed), the Gaian **sandbox** API with real testnet USDC, WebAuthn passkeys (automated runs use a headless virtual authenticator).
- **Simulated rails (labelled):** fiat deposit (UPI), KYC, the INR payout and the anchor's INR rate are mock adapters in the demo; the production launch gate refuses them. Gaian is its sandbox: no real fiat reaches a real recipient. **No mainnet, no real money.**
- **Deployed on testnet, now switched off:** the platform ran on AWS (EC2 for the services, RDS for the databases) behind HTTPS at `register.`, `admin.` and `api.nordstern.live`, with each launched anchor served at `<slug>.nordstern.live`. Provisioning a new anchor was run end to end against it, as shown in the demo video. The servers are off to save costs. The passkey and Gaian runs are still shown from the reproducible local stack.
- **Known gap, found by our own B6 run (F1):** against Anchor Platform 5.0.1 the SDK's withdrawal *payment* path refuses to pay (safe, nothing sent) because the business server does not yet write the locked terms back to the Anchor Platform. SDK payment and crash recovery are proven by the SDK suites and the loopback simulator; the anchor side of a withdrawal is proven live.
- **Not yet demonstrated:** B6 against an independently provisioned anchor (our own stack is what the B6 suites ran against). The hosted stack uses the DIDIT sandbox and Razorpay test mode, because the launch gate refuses mock rails.
