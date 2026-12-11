# Gaian international QR payments: research and integration plan (for approval)

Status: **G0 done (see GaianG0Findings.md); G1-G3 implemented (provider, validator, durable orders) and tested; G4-G7 pending review.** Source: Gaian API v2 documentation read 2026-12-11 (30 pages, `developer.gaian.network`);
no live endpoint was called (no credentials yet). Anything the docs do not state is marked **NOT STATED**. Items to prove against the
sandbox are in "G0 spike".

## 1. Scope and positioning

- **A separate product capability ("Pay abroad by QR"), not part of the INR anchor flow.** The anchor flow is INR to USDC (SEP-24).
  Gaian is USDC on Stellar to a foreign fiat QR (VN, PH, BR, AR, PE, TH, ID, CO). India is **not** a Gaian corridor. The two compose
  (a customer can buy USDC at the anchor, then pay a QR), but they share no state machine, no tables, no code path.
- **Classic (G...) wallets only.** The wallet signs an unsigned XDR Gaian returns. Passkey/contract accounts are excluded (also: Soroban
  transactions cannot carry the MEMO_TEXT Gaian requires).
- Not an exchange, not a wallet: NordStern never holds the customer's key or USDC. We broker quote, order, and verification.

## 2. What the API is (facts from the docs)

| Step | Call | Notes |
|---|---|---|
| Register | `POST /api/v2/users` (no body) | `userId` is Gaian-generated (`usr_...`); wallets via `POST /users/{id}/wallets` (409 if the address belongs to any other user in our tenant) |
| KYC | `POST /users/{id}/kyc-url` (hosted Didit link) or `POST /users/{id}/kyc` (direct data + images) | async; webhook `user.status.updated`; **gate on `markets[country].status === APPROVED`**, not `kycStatus` |
| Parse QR | `POST /payments/parse-qr` | no identity needed; full detail for VN/PH only |
| Quote | `POST /api/v2/quote` `{qrString, amount, chainId:148, settlementCurrency, fromAddress, userId}` | **120 s, single use**; `USER_NOT_ELIGIBLE` 403 until KYC approved for the corridor |
| Order | `POST /api/v2/orders` `{quoteId, sourceAsset: USDC|XLM}` | returns shared `depositAddress`, **unsigned `encodedTransaction` (base64 XDR)**, `memo` (MEMO_TEXT), `expiresAt`, `settlementAmount`, `sendMax` (XLM path payment, quote + 1% slippage) |
| Pay | wallet signs + submits the XDR | tx can only land before `expiresAt` (`tx_too_late` after) |
| Verify | `POST /orders/{id}/verify` `{transactionHash}` | HTTP 200 always; branch on `data.status`: 0 pending (resubmit **same** hash), 1 verified, 2 failed (`reasonCode: ORDER_EXPIRED` on Stellar) |
| Status | `GET /orders/{id}`; webhook `order.status.updated` | 0 pending, 1 awaiting_deposit, 2 payment_received, 3 queued, 4 processing, **10 completed**, **20 failed**, **21 cancelled**, **22 expired**, 99 unknown. Stop at 10/20/21/22 |

**Auth:** headers `X-Gaian-Key`, `X-Gaian-Timestamp` (unix s), `X-Gaian-Signature` = base64url (**padding kept**; Node's `digest("base64url")`
strips it and gives 401) of HMAC-SHA256 over `apiKey + METHOD + path + query + canonicalBody + timestamp`, where canonicalBody is JSON with
top-level keys sorted, compact. **Per-user isolation:** there is no per-user credential; our backend holds one tenant key pair and passes
`userId`; foreign-tenant resources return NOT_FOUND. Keys must never reach a browser. **Webhook auth:** `X-Gaian-Signature: sha256=hex(HMAC(secret, "{ts}.{rawBody}"))`, plus `X-Gaian-Delivery` for dedupe.

**Money limits:** account cap USD 4,000 (higher needs KYB); per-user daily/weekly caps; tenant fee fields on the quote
(`protocolFeeUsd`, `minimumFeeUsd`, `tenantFeeUsd`); no refund API (refund policy = email, 30-day claim window).

## 3. What the docs do NOT tell us (risk register)

1. Whether `sandbox.gaian.network` serves **Stellar testnet or mainnet** (root returns 404; docs list one `chainId` enum). If mainnet, "sandbox" payments may move real USDC (cap USD 4,000).
2. **No idempotency key**; duplicate-order guard is only "a quote is single-use" (409). Whether a timed-out Place Order returned an order we can find: NOT STATED.
3. Order `expiresAt` duration; amount tolerance; under/over/late payment behaviour; wrong-memo result code (inferred `failed`); `99 unknown` recovery; refund of an on-chain payment whose order later fails/expires: all NOT STATED.
4. Request-replay window (timestamp tolerance) and tenant rate limits: NOT STATED.
5. Terms are silent on **anchors/platforms/sub-tenants** (we would broker for our customers under one tenant key). Needs written confirmation from Gaian.
6. KYC must be done **through Gaian** (hosted Didit link); importing our existing DIDIT result needs partner onboarding. Our "universal DIDIT KYC" does not satisfy Gaian by itself.
7. Doc inconsistencies: corridor lists disagree (TH/ID/CO vs BO), order status 0/1 labelling, quote `amount` unit (fiat vs settlement) ambiguous.
8. Test data: only one VietQR string for sandbox. No test wallets or test tx hashes.

## 4. Architecture

```
customer app (classic wallet via Freighter)
    |  /biz/customer/pay/*   (ns_customer session, proven wallet)
business-server  --- QrPayProvider interface (mock default) ---> GaianProvider (HMAC client)
    |  qr_payments, qr_payment_events, qr_payment_reviews (Postgres)        |  tenant key from SecretStore (never DB/browser)
    |  /webhooks/gaian (raw body, signature, dedupe)                        v
    |  reconciler (poll + Horizon check)                               Gaian API v2
operator console: Pay tab (orders, review queue, health, spend vs cap)
SDK: ns.qrPay.* (classic-wallet sessions only)
```

Principles carried over from the anchor stack: vendor behind an interface with a **mock default**; secrets via `SecretStore`; testnet/sandbox the
default and mainnet a deliberate config; money moves are async, idempotent, and never blindly retried; operator decisions need role + reason + note + audit.

### 4.1 Identity and isolation
- `qr_payer` maps our customer id to a Gaian `userId` (created lazily, one per customer; unique both ways). Every `/pay` route resolves the customer from the session and loads **only rows with that customer id**; a Gaian `orderId` is never accepted from the client without an ownership check.
- The paying wallet must be one of the customer's **proven** wallets (existing identity layer); contract accounts refused.
- Gaian credentials: one tenant pair per anchor deployment in the `SecretStore`; the console shows "configured / last success / key expiry", never the value.

### 4.2 Order state machine (ours, authoritative for money)
`quote_issued -> order_requested (claim) -> order_created -> awaiting_signature -> submitted(txHash persisted) -> verifying -> processing -> completed`
terminals: `completed`, `failed_unpaid` (nothing left the wallet), `needs_review` (money may have left). Every transition is a conditional UPDATE (at-most-once), event-logged.

### 4.3 Transaction validation (the key security control)
The XDR is built by a third party and handed to the customer's wallet to sign: it is **hostile input**. Before the wallet is ever asked to sign, the server decodes `encodedTransaction` and requires ALL of:
- network passphrase = configured network; source account = the customer's proven wallet; exactly one operation;
- operation = `payment` of **USDC with the pinned issuer** (or `pathPaymentStrictReceive` for the XLM option with `sendMax <= quoted + 1%`), destination = `depositAddress`, amount equal to `settlementAmount` (our configured tolerance 0);
- memo is `MEMO_TEXT` and equals the order `memo`; time bounds `maxTime <= expiresAt`; no extra operations, no `setOptions`, no source-account overrides, fee <= cap;
- `depositAddress` matches an **allowlist/pin** (alert on change; operator must confirm a new one);
- the client app independently re-checks the same rules (defence in depth) and shows the human terms (payee, fiat amount, USDC amount, fees) taken from the quote, not from the XDR.
Any failure: order `failed_unpaid`, nothing signed, operator alert.

### 4.4 Idempotency and uncertain outcomes
- **Place Order:** insert our row with `order_requested` under a unique key (`customer, quoteId`) *before* the call; one claim, one call. A timeout/5xx is **never retried with a new quote**: state `order_unknown`, then recover by listing the user's orders (`GET /users/{id}/orders`, filter by amount/QR/time) and matching; unmatched after a window goes to `needs_review`.
- **Payment submitted, outcome unknown:** persist `txHash` before submit (client reports it; reconciler also finds it on Horizon by deposit address + memo, durable cursor as in the treasury ledger). Verify returning `0` resubmits the **same** hash; never a new order.
- **Money left, order not completing** (verify `2`, `ORDER_EXPIRED`, or status 20/21/22 after an on-chain payment): `needs_review`; Gaian has no refund API, so the operator queue records the refund claim (email to Gaian) with reason + note, and the order can never be re-paid.
- **Webhooks** are an accelerator, never the source of truth: signature verified over raw bytes, our own timestamp tolerance, dedupe on `X-Gaian-Delivery`; the poller reconciles every non-terminal order.
- **Limits:** our own per-customer daily cap below Gaian's, plus a global tenant spend counter vs the USD 4,000 cap; quotes expire in 120 s so the UI re-quotes rather than reusing.

## 5. Implementation tasks (dependency order)

| # | Task | Output |
|---|---|---|
| **G0** | **Spike (needs the API key):** HMAC client; parse the VietQR sample; create user, KYC link, quote, order; **record which Stellar network the sandbox uses**, `expiresAt` duration, memo/XDR shape, verify behaviour, error bodies. Read-only first; no payment until network is known. | `docs/` findings + fixtures |
| G1 | `QrPayProvider` interface + mock server (Testcontainers-style fixture) + `GaianProvider` (HMAC, canonical JSON, base64url with padding, typed errors) | package + tests |
| G2 | XDR validator (4.3) with a hostile-XDR corpus (wrong dest, asset, amount, memo, extra ops, time bounds, source) | unit tests |
| G3 | DB migration, state machine, claim/recovery, reconciler, webhook endpoint, per-customer limits | business-server + real-Postgres tests |
| G4 | Customer app: "Pay abroad" (scan/paste QR -> parse -> quote -> confirm -> sign -> status), KYC link step, classic wallets only | anchor-client |
| G5 | SDK `ns.qrPay` (quote/order/validate/verify/status), classic sessions only | `packages/sdk` + tests |
| G6 | Operator console: Pay tab (orders, review queue with role/reason/note, health, spend vs cap, key-expiry warning) | console |
| G7 | Docs, runbook, CI wiring, security review, go-live checklist | docs |

Hackathon fit (deadline Dec 20): G0 the day the key exists; G1-G3 about 2-3 days; G4-G6 about 3 days; ~2 days buffer. If the sandbox is mainnet-only, the demo uses a
small capped real payment, or the mock provider for the recorded flow with the live path demonstrated once.

## 6. Acceptance criteria
1. No Gaian key/secret in repo, DB, logs, browser bundle or API responses (grep + bundle scan test).
2. HMAC matches Gaian's server (sandbox 200, tampered body 401); padded base64url; canonical JSON proven by tests.
3. A customer can read/act only on their own payers/orders (cross-customer attempts return 404; tested).
4. Hostile XDR corpus: every malformed or malicious transaction is refused before signing.
5. At-most-once: concurrent place-order and verify calls produce one order / one verify transition; a timed-out place-order never creates a second order; killing the process between each step recovers to the right state.
6. A payment whose order later fails/expires lands in `needs_review` and cannot be re-paid; the operator action is audited (role, reason, note).
7. Webhook replay, bad signature and stale timestamp are rejected; dedupe works; polling alone reaches the same terminal state.
8. Contract accounts and withdrawals-style flows are refused; the INR anchor flow is untouched (existing suites green).
9. Real sandbox run: parse -> quote -> order -> sign -> submit -> verify -> `completed` for the VietQR sample.

## 7. External blockers (need the user / Gaian)
1. **Gaian API key pair** (self-serve at `client-admin.gaian.network`; sandbox label). Needed for G0.
2. **Sandbox network** answer (testnet vs mainnet) and whether the same key works in both.
3. Written confirmation that a platform may broker for its own customers under one tenant (ToS silent), and the shared-KYC import path if we want to reuse DIDIT.
4. Funds: a classic Stellar wallet holding USDC (testnet or capped mainnet depending on #2) and a funded test XLM balance.
5. Corridor reality: India is not served; demos use VN (the only documented test QR).
6. Existing release blockers remain open: B6, Anchor Platform amount_out/expiry sync, live Horizon/Cashfree verification.
