# Gaian G0: sandbox verification (no integration code)

Purpose: answer, with evidence, the questions in `docs/architecture/GaianIntegrationPlan.md` §3 before any of G1-G7 is built. Nothing here
is imported by the business-server; it is a standalone, read-mostly probe.

## Safety
- **Cannot move money:** there is no code that signs or submits a Stellar transaction. The order's unsigned XDR is only *decoded*.
- Credentials come from the **environment only** (`GAIAN_API_KEY`, `GAIAN_API_SECRET`), never files, never printed (redacted from
  output and from `gaian-g0-findings.json`, which is git-ignored anyway).
- The production host is refused unless `--allow-production`, and stages 3-5 never run against it.
- Any real payment (even $5) is a separate, explicitly approved step. If the sandbox turns out to be mainnet-only, development
  and CI use a clearly labelled **mock provider**; this probe still stops before payment.

## Run
```bash
export GAIAN_API_KEY=...  GAIAN_API_SECRET=...            # from client-admin.gaian.network (label "sandbox")
export GAIAN_TEST_WALLET=G...                              # optional: a classic Stellar account to register
node --test scripts/gaian-g0/                              # offline: signing + XDR analysis tests (no network)
node scripts/gaian-g0/probe.mjs --stage 1                  # auth, rates, QR parse, auth/replay/skew behaviour
node scripts/gaian-g0/probe.mjs --stage 2                  # create user (+wallet), hosted KYC link, markets, limits
node scripts/gaian-g0/probe.mjs --stage 3 --user usr_.. --amount N --country VN [--qr ...] [--currency USDC]
node scripts/gaian-g0/probe.mjs --stage 4 [--quote qt_..] [--dup]    # place an order, decode XDR, find the network; --dup probes idempotency
node scripts/gaian-g0/probe.mjs --stage 5 --order ord_.. --user usr_.. [--verify-nonexistent]
```
Stage 3 needs the user's KYC to be APPROVED for the corridor (finish the hosted link from stage 2 first; otherwise `USER_NOT_ELIGIBLE` is itself a finding).

## What each stage records (`gaian-g0-findings.json`)
| Question (plan §3) | Where |
|---|---|
| Does the key work; HMAC correct (padded base64url) | `s1.exchangeRate`, `s1.authProbes.tamperedSignatureStatus` |
| Timestamp tolerance; request replay | `s1.authProbes.timestampSkewStatus`, `exactReplayStatuses` |
| Sandbox Stellar network (**testnet vs mainnet**) | `s4.xdrAnalysis.networkFromIssuer` (+ `parsedAs`) |
| Order lifetime / `expiresAt` vs tx time bounds | `s4.orderLifetimeSeconds`, `s4.xdrAnalysis.checks.maxTimeVsExpiresAt` |
| XDR shape: ops, memo, fee, source, amount vs settlement | `s4.xdrAnalysis` |
| Duplicate place-order behaviour (idempotency) | `s4.duplicatePlaceOrder` |
| KYC link / market status / limits / `USER_NOT_ELIGIBLE` | `s2.*`, `s3.quote` |
| Rate-limit headers | `rateLimit` inside any stage's record |
| Uncertain-state lookups | `s5.orderStatus`, `s5.listOrders`, `s5.verifyNonexistentHash` |

Pause after G0 with these findings; G1-G7 start only on approval.
