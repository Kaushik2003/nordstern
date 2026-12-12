# NordStern: submission summary (Stellar testnet)

**Hackathon:** Build Your Bridge. **Tracks:** Open / Builder Tools, and Stellar Payments with Fystack & Gaian (we integrate Gaian). **Ecosystem tools combined:** Reflector, Smart Wallets (Smart Account Kit; not kalepail's Passkey Kit), Gaian.
**Repository:** https://github.com/manovHacksaw/nordstern · Marketing site (not a deployment of this platform): https://www.nordstern.live

## One line
**NordStern is infrastructure that lets a business become a compliant Stellar anchor without building the protocol, KYC, payments and operations stack itself, and lets any app talk to those anchors through one typed SDK.** Everything shown is on **Stellar testnet** (and Gaian's sandbox); nothing here moves real money.

## The problem
An anchor (the on/off-ramp between local currency and Stellar assets) needs SEP servers, KYC, payment rails, treasury, reconciliation and an operator console. Every new anchor rebuilds the same stack, and wallets and apps have no uniform, safe way to discover anchors, compare quotes and move money through them.

## What we built
| Layer | What it does | Where |
|---|---|---|
| **Anchor-as-a-service** | One-click provisioning of a full anchor stack per business: Stellar Anchor Platform 5.0.1, business server, customer app, operator console, per-anchor database, keys and asset | `anchor-service/control-plane`, `platform/*`, `anchor-template/*` |
| **`@nordstern/sdk`** | Typed TypeScript SDK: discover anchors, compare quotes, authenticate (SEP-10 and SEP-45), run SEP-24 deposits/withdrawals, validate every payment before a wallet signs, recover from crashes, international QR payments | `packages/sdk` (+ example Next.js app) |
| **Reflector oracle** | An independent price reference guards every quote and withdrawal rate lock: it never sets a price: it warns (advisory mode, the default) or can pause new orders (enforce mode) when the anchor's rate deviates from it (staleness, jumps, depegs) | `anchor-template/business-server/src/reflector`, `pricing.ts`, console "Price oracle" card, SDK `quotes` |
| **Smart Account Kit (passkeys)** | Customers create a **passkey smart wallet** (Soroban contract account) with sponsored (gasless) creation through an OpenZeppelin relayer gateway (implemented and unit-tested; not part of the one-command local demo, where a throwaway funded key pays the deployment), log in with **SEP-45**, receive deposits at a `C…` address, recover funds and link the wallet to their profile with a network-verified proof | `anchor-template/anchor-client/lib/passkey.ts`, `packages/sdk/src/sep45.ts`, `infrastructure/relayer`, `infrastructure/testnet-contracts` |
| **Gaian** | "Pay abroad by QR": scan a Vietnamese (and other) QR code, see the exact USDC, fees and payment window, approve **one** USDC payment from a classic wallet, Gaian pays the recipient; durable order state, hostile-XDR validation, ambiguous-outcome recovery, operator review | `anchor-template/business-server/src/qrpay`, customer app `/pay`, console "QR payments", SDK `ns.qrPay`, `scripts/gaian-g0` |

## Why it is safe to rely on (what we are proudest of)
- **Money moves exactly once.** Every payment path is idempotent and crash-safe: claims before provider calls, persisted transaction hashes, ambiguous outcomes resolved by reading (never by retrying), conditional state transitions, leases for several server instances, a shared provider-call budget.
- **Hostile input is assumed.** Provider-built transactions are validated field by field (network, payer, issuer, destination, exact amount, memo, fee, time bounds) in the server, the customer app and the SDK, before signing and again before submission; SEP-45 challenges get the spec's full validation.
- **Honest about failure.** If funds leave a wallet and the provider fails, the product says they may not be recoverable and routes it to an audited operator review. It never promises an automatic refund.
- **Tested.** 500+ business-server tests on a real Postgres, 380+ SDK tests, and live end-to-end runs against the real Gaian sandbox and Stellar testnet (browser to settlement, 15 checks).

## Ecosystem tools used
Stellar Anchor Platform 5.0.1 (SEP-1/10/12/24/45), Soroban smart accounts (**Smart Account Kit**) with OpenZeppelin relayer sponsorship, **Reflector** price oracle, **Gaian** payments API, Stellar SDK. See `ARCHITECTURE.md`.

## What is real and what is simulated (be precise)
- **Live testnet integrations (real):** Stellar testnet transactions, Soroban contracts and smart wallets, SEP-45, the Anchor Platform 5.0.1, Reflector oracle reads (read-only reads of Reflector's mainnet contracts, nothing submitted; the testnet fiat oracle has no INR feed), the Gaian **sandbox** API with real testnet USDC, passkeys (WebAuthn; automated runs use a headless virtual authenticator).
- **Simulated rails (labelled):** fiat deposit (UPI), KYC, the INR payout and the anchor's INR rate are mock adapters in the demo; the production launch gate refuses them. Gaian is its sandbox: no real fiat reaches a real recipient. **No mainnet, no real money.**
- **Not a deployment:** nordstern.live is the marketing website. The updated platform is demonstrated from the reproducible local stack and the demo video, not from a hosted deployment. Production needs the items in `docs/runbooks/ReleaseReadiness.md` (live Cashfree/Horizon verification, Anchor Platform amount/expiry sync, Gaian production terms, an audit of the smart-wallet contracts).

## Try it
- Fastest: `demo/local/README.md` (`demo/local/up.sh` then `demo/local/check.sh`), `docs/submission/EVIDENCE.md` (what we ran and what it printed) and the demo video.
- SDK in 10 lines: `packages/sdk/README.md`; example app: `packages/sdk/examples/nextjs`.
- Safety story and failure handling: `apps/docs/content/docs/engineering/qr-payments.mdx`, `passkey-wallets.mdx`, `price-oracle-and-rate-lock.mdx`.
