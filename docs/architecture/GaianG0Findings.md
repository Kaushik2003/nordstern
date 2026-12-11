# Gaian G0: verified sandbox findings (2026-12-11/12)

Run with `anchor-template/business-server/scripts/gaian-g0` against `https://sandbox.gaian.network` using a sandbox key pair. No money moved
(the probe cannot sign or submit). Everything below was observed live unless marked *(docs)*.

## Decisive answers
| Question | Finding |
|---|---|
| Sandbox network | **Stellar TESTNET.** The order's unsigned XDR pays `USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` (Circle's testnet USDC issuer). A mock provider is **not** required; a real end-to-end payment on testnet costs nothing but needs testnet USDC. |
| Key scoping | Production and sandbox keys are **separate pairs**. A production key on the sandbox host (and any key at all, even a bogus one) returned HTTP 500. A key created in the dashboard with the sandbox label works on the sandbox host. Production host: sandbox key untested. |
| HMAC | Verified: signed GET and POST succeed; tampered signature = 401. Signature is base64url **with padding**. A body of `{}` must be sent as **no body** (signing `{}` gives 401). |
| Timestamp tolerance | **Very tight**: +/-60 s already returns 401. The server clock must be NTP-accurate and the timestamp taken per request. |
| Replay | The identical signed request replayed returned **200 both times**: no replay protection on Gaian's side; ours must not depend on it. |
| Rate limits | Headers `x-ratelimit-limit/remaining/reset` present. Sandbox 99,999/h; production key 5,000/h. Per-user velocity 4 orders / 60 s (`/limits/user`). |
| `X-Request-ID` | Docs say optional; the gateway returns **400 when missing**. Always send a UUID. |

## Lifecycle as observed
1. **Register/KYC.** `POST /users` (no body) -> `userId`. Wallet: `POST /users/{id}/wallets {address, chain:"stellar"}`; an address can belong to one user only (409 "wallet address already registed").
   Hosted KYC link: `POST /users/{id}/kyc-url` (no body) -> Didit session URL. **Direct KYC** (`POST /users/{id}/kyc`, synthetic test data, no images) returned `APPROVED` instantly in the sandbox.
   KYC attributes propagate **asynchronously**: a quote issued immediately after approval returned `403 NATIONALITY_REQUIRED`; ~10 s later it succeeded. Poll `GET /users/{id}/markets` (`APPROVED`) before quoting.
2. **Cross-border rule.** A Vietnamese-national user cannot pay a VN QR: `403 ERR_COUNTRY_BLOCKED` ("not permitted for your nationality in VN"). A PH national could.
3. **Parse QR** (`POST /api/v2/parseQr`, no identity): sandbox sample returns `qrProvider vietqr`, bank BIN, account number, beneficiary name. The same sample on production is `QR_ACCOUNT_INVALID`: **sandbox test data does not work on production** (and vice versa).
4. **Quote** (`POST /api/v2/quote`): `amount` is the **fiat** amount (50,000 VND -> 2.1313699 USDC at 25,804.9999); `settlementCurrency` is the **crypto** asset (`USDC`; `VND` is rejected with `UNSUPPORTED_SETTLEMENT_CURRENCY`). Fields: `quoteId`, `fiatAmount`, `settlementAmount`, `settlementBaseUsd`, `protocolFeeUsd`, `minimumFeeUsd`, `tenantFeeUsd`, `exchangeRate`, `expiresAt`. TTL 120 s.
5. **Place order** (`POST /api/v2/orders {quoteId, sourceAsset:"USDC"}`):
   - The payer's `fromAddress` account **must exist on Stellar** (funded): for an unfunded account the call returned **500 `INTERNAL_ERROR`** with a reference (`ERR-...`) and **no order was created** (list orders empty; the quote stayed usable). So a 500 here is not proof an order exists *or* doesn't: reconcile by listing.
   - Success: `orderId`, `status 1 awaiting_deposit`, shared `depositAddress`, `tokenAddress` (asset:issuer), `settlementAmount`, `settlementAmountBaseUnits`, `memo`, `expiresAt`, base64 `encodedTransaction`.
   - **Order expiry == the quote's expiry** (not a fresh window): the customer has only the *remaining* quote lifetime (<= 120 s minus latency) to sign and submit. `expiresAt` equals the transaction's `maxTime`.
   - Memo = `MEMO_TEXT`, the **last 12 hex characters of the orderId** (`...-03aafe5c9a18` -> `03aafe5c9a18`).
6. **The unsigned XDR** (decoded): source = the payer account, sequence set, fee 100 stroops, exactly **one `payment` operation**, destination = `depositAddress`, asset = the tokenAddress USDC, amount = `settlementAmount` exactly, memo text as above, time bounds [0, expiresAt], **0 signatures**. All seven plan §4.3 checks pass on this order (`oneOperation`, destination, memo, amount, time bounds, unsigned, issuer).
7. **Idempotency.** Re-placing an order for a consumed quote -> `409 CONFLICT "order already submitted for this quote"`: the 409 does **not** include the existing `orderId`. Recovery therefore = `GET /users/{id}/orders` (returns `orderId`, status, `fiatAmount`, `expiresAt`; the quoteId is not in the list) and match by amount/time.
8. **Status / verify.** `GET /orders/{id}` -> `1 awaiting_deposit`. `POST /orders/{id}/verify {transactionHash: "00..0"}` -> HTTP 200, `status 0 pending`, message "tx not found" (as documented).

## Payment spike (testnet USDC, throwaway wallet; verified live 2026-12-12)
Every submission was guarded (testnet passphrase + Horizon, the testnet USDC issuer, a single payment to the order's deposit address, <= 5 USDC) and printed network/issuer/destination/amount first.

| Scenario | Result |
|---|---|
| Correct payment | `verify` -> `1 verified` ("verified and dispatched"), order `processing` within ~1 s, `completed` ~10 s later. Settlement amount shown on the final order is rounded to 6 dp (`2.131370`) although the order said 7 dp (`2.1313699`). |
| Wrong memo | `verify` -> `2 failed` ("memo does not match expected order memo"); order terminal `failed`. **The USDC is not returned**: payer balance unchanged hours later; there is no refund endpoint. |
| Underpayment (90%) | `verify` -> `2 failed` ("amount 19182329 < expected 21313699"); order `failed`; funds not returned. The check is exact (`<`), overpayment untested. |
| Late payment (correct memo + amount, ~190 s after `expiresAt`, tx built without the order's time bounds) | **Verified and completed.** The order still read `awaiting_deposit` after expiry (no auto-expiry observed within 3 min); Gaian does not enforce `expiresAt` itself: only the transaction's own time bounds do. `ORDER_EXPIRED` was not observed. |
| Re-verify a completed order, 5 concurrent | all `409`; order stays `completed`. |
| Verify order B with order A's already-used hash | `verify` -> `2 failed` (memo mismatch) and **order B became terminal `failed`**: a failed verify is terminal, so never verify speculatively. |
| Order list | items carry `orderId, status, fiatAmount, fiatCurrency, cryptoAmount, expiresAt, createdAt, payment, cryptoTransfer` (no quote id, no memo). `expiresAt` = the quote's expiry **rounded to the nearest second**. Two same-amount quotes issued 1.5 s apart had different rounded expiries. |
| Quote / order lifetime | observed **~180 s** (docs say 120 s); the order's `expiresAt` equals the quote's. An expired quote: `404 Quote not found`. Never hardcode it: use `expiresAt`. |
| Velocity | the 5th order inside 60 s: `429 ERR_USER_RATE_LIMIT_EXCEEDED` ("at most 4 per 60 seconds. Try again in N seconds"); not executed. |

## Webhooks (bounded investigation; partly unverified)
- Management API works: `POST /api/v2/webhook-endpoints {url, eventTypes}` returns `id` + `secret`; `.../test` delivers a signed sample synchronously. A real `order.status.updated` ping arrived through an ngrok tunnel with a **valid** signature (`X-Gaian-Signature: sha256=hex(HMAC_SHA256(secret, "{X-Gaian-Timestamp}.{rawBody}"))`), `Content-Type: application/json`, `X-Gaian-Event`, `X-Gaian-Delivery`, ~0-1 s clock skew; payload keys `orderId,status,fiatAmount,fiatCurrency,cryptoAmount,cryptoCurrency,exchangeRate,createdAt,updatedAt` (no `statusLabel` in the sample).
- **Not verified:** deliveries for real orders. Across two runs (endpoint subscribed to `order.status.updated`, then `*`), orders went `processing` -> `completed` and Gaian's own delivery log for the endpoint stayed **empty** for several minutes. Retry cadence and failure behaviour therefore remain unobserved. Decision: webhooks are optional notifications; polling + reconciliation complete every lifecycle.

## Still unverified
- Overpayment behaviour; `ORDER_EXPIRED`; whether Gaian ever refunds a failed payment (none observed); webhook deliveries for real orders and retry cadence.
- Whether `sourceAsset: XLM` (path payment) works on testnet (not used: classic USDC only).

## Implications for the plan
- G1: signing client must send `X-Request-ID`, no-body for empty objects, accurate clock, padded base64url. Nothing may rely on Gaian replay protection.
- G3: the order claim row must be written before the call; a 500 or timeout is `order_unknown` and recovered by listing; a 409 for a consumed quote also means "look it up".
- G4/UX: the sign-and-submit window is the remaining quote time (< 120 s). Re-quote right before confirmation; show a countdown; abort if less than ~45 s remain.
- Customer app must ensure the paying account is funded and holds USDC with a trustline before quoting.
- KYC: direct submission is accepted in the sandbox; production KYC and reuse of our DIDIT result remain unapproved (partner step).
