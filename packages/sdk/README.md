# @nordstern/sdk

TypeScript SDK for **Nordstern-provisioned Stellar anchors**.

> **Status:** feature-complete for the hackathon MVP (S1–S7, example app, docs). Private and unpublished. The non-interactive B6 integration suites (discovery, SEP-10, SEP-24 start/read/watch) pass against a **local** Anchor Platform 5.0.1 stack (`demo/local`, testnet); B6 against an **independently provisioned** anchor, and the interactive/hand-run steps, are still pending (`tests/integration/README.md`).
> Docs: `apps/docs/content/docs/sdk/` (published with the docs site). Example: `examples/nextjs`. Verification checklist: `tests/integration/README.md`.

## Install

The package is **not published yet** (`private: true`, version `0.0.0`). Until then, install it from this repository. All three work, and each was verified (ESM, CommonJS and TypeScript consumers):

```bash
# 1. a tarball you can hand to anyone (what `npm publish` would upload: dist/, README.md, package.json)
cd packages/sdk && npm ci && npm run build && npm pack          # writes nordstern-sdk-0.0.0.tgz
npm install /path/to/nordstern-sdk-0.0.0.tgz                      # in your own project

# 2. straight from the working tree (how packages/sdk/examples/nextjs consumes it)
npm install /path/to/nordstern/packages/sdk                       # after `npm run build` there

# 3. once published
npm install @nordstern/sdk
```
Requires Node 18+. `@stellar/stellar-sdk` (13.x) is a regular dependency.

```ts
import { Nordstern, money, fiatAsset, stellarAsset } from '@nordstern/sdk';

// testnet is the default; the aggregator URL is required (we don't assume the prod gateway serves testnet)
const ns = new Nordstern({ aggregatorUrl: 'https://<your-testnet-aggregator>' });

const usdc = stellarAsset('USDC', 'G…ISSUER');
const anchors = await ns.anchors.list({ asset: usdc, rail: 'UPI' });

// Indicative quotes, ranked by what the user NET-receives (fees included). Buy: pay fiat. Sell: send the asset.
const quotes = await ns.quotes.compare({ side: 'buy', pay: money(fiatAsset('INR'), '1000'), asset: usdc, rail: 'UPI' });

// SEP-10: the wallet signs only a challenge that passed full validation; the token stays private to the Session.
const session = await ns.sessions.open({ anchorId: quotes[0]!.anchorId, wallet /* a WalletAdapter */ });
```

```ts
// SEP-24 withdrawal: the anchor's interactive page does KYC and payout details — the SDK never bypasses or automates it.
const w = await ns.withdrawals.start(session, { asset: usdc, amount: '10' });
openPopup(w.url);                       // your UI; treat the URL as a secret (it may embed a token)

// …once the anchor reports `pending_user_transfer_start`, send the on-chain payment.
// The SDK builds the transaction itself (the anchor never supplies XDR), verifies it, and the wallet only signs.
try {
  const receipt = await ns.withdrawals.pay(session, w, { wallet, approve: (s) => confirmInUi(s) });
} catch (e) {
  if (e instanceof OutcomeUnknownError) { /* DO NOT pay again. Persist e.hash; resolve with ns.withdrawals.recheck(...) / checkPayment(hash) */ }
}
```

```ts
// Track it: cancellable, bounded, stops at SEP-24's terminal states.
const ac = new AbortController();
for await (const tx of ns.transactions.watch(session, w, { intervalMs: 3000, timeoutMs: 600_000, signal: ac.signal })) {
  render(tx.phase, tx.status);          // `phase` is for display; use `status` / `terminal` for logic
}
const done = await ns.transactions.waitForTerminal(session, w);
```

## What exists today

| Module | What it gives you |
|---|---|
| `assets` | Issuer-qualified asset identity (`stellar:USDC:G…`, `stellar:native`, `iso4217:INR`). A ticker is never an identity; issuers are strkey-validated. |
| `money` | Amounts are **decimal strings** (numbers are rejected). 7 decimals for Stellar assets, 2 for fiat, int64 ceiling enforced, exact comparison via bignumber.js. |
| `errors` | Typed errors with stable `code`s, sanitized by construction (no headers, bodies, tokens or query strings). |
| `config` | `testnet` by default; `mainnet` needs `allowMainnet: true`. |
| `Nordstern` | `anchors.list/get`, `quotes.compare/get`, `sessions.open/get/clear`. Every response is runtime-validated (zod) and the reported **network is verified** (`NetworkMismatchError`). |
| `quotes` | Always **indicative** (`binding:false` enforced). Answer must match the question (side, issuer-qualified asset, amount); arithmetic is cross-checked; ranking is client-side, direction-aware; unknown limits are surfaced, never "unlimited". |
| `sessions` | SEP-10 via stellar-sdk `WebAuth` (+ extra checks: exact operation set, required `web_auth_domain`, bounded time bounds, client binding). Tokens are private to a `Session`, scoped per network+anchor+account, and released only to the anchor's own host. Contract (`C…`) accounts → clear "needs SEP-45" error; not implemented. |
| `deposits` / `withdrawals` | SEP-24 interactive start (URL, anchor identity, asset **issuer** and ownership validated); `withdrawals.pay` builds the payment locally with stellar-sdk, **re-verifies** destination/asset/amount/memo/fee/source/expiry/sequence, shows a `PaymentSummary`, re-checks the anchor's instructions, then has the wallet sign and **re-verifies what comes back**. `deposits.canReceive/addTrustline` handle `pending_trust`. |
| `transactions` | `get`, `watch` (async iterator), `waitForTerminal`, `waitForStatus`. Polling honours `AbortSignal` (also inside the sleep), a configurable interval (min 500ms), an overall timeout (a timeout is **not** a terminal state), backs off on transient errors (honouring `Retry-After`) and stops immediately on 404 / rejected session / malformed data. Terminal set is exactly SEP-24's: `completed, refunded, expired, no_market, too_small, too_large, error`. |
| payment safety | Idempotent per anchor transaction (repeat calls join, replay the receipt, or are refused while unresolved). An uncertain submit is **never retried**: it is resolved by looking the hash up, and if that cannot be settled you get `OutcomeUnknownError` (with the hash). Cancelling after submission starts also yields `OutcomeUnknownError`, never a clean "cancelled". |
| `http` *(internal)* | https-only, no redirects, timeouts + `AbortSignal`, retries **only safe reads**, never writes; capped response size. |

## Principles (apply to everything added later)

- The SDK never holds or asks for private keys; wallets sign through an adapter.
- Quotes from the aggregator are **indicative**; the anchor's interactive flow is the source of truth.
- Client-side validation is a convenience, not a security boundary — the backend enforces.
- Financial writes are never silently retried.

## Develop

```bash
npm install
npm run typecheck && npm test && npm run build
```

Targets Node ≥ 18 and modern browsers (ESM + CJS). React Native is **not** claimed until tested.

## Limitations (read before relying on this)

- **Not verified against a live provisioned anchor yet.** Interactive-URL host, `GET /transaction?id=`, string amounts (SEP-24 3.8.0) and SEP-10 specifics are tested only against in-process fakes. Discrepancies must be investigated, not worked around by loosening checks.
- **Fiat precision.** Amounts use the currency's ISO 4217 minor unit from a complete, hand-maintained table (JPY 0, KWD 3, INR 2 …). **A code ISO 4217 does not define is rejected, never assumed to have 2 decimals.** **But the aggregator's quote engine is INR-only** and rounds fiat to 2 decimals, so `/v1` quotes refuse any other currency (`unsupported_currency`). Multi-currency quoting needs per-currency rates and per-currency rounding server-side first.
- **Duplicate-payment protection is per client instance, in memory. It is NOT global.** Two tabs, two devices, two servers, or one process after a restart do not know about each other. Your app must (1) serialise payments per anchor transaction itself (e.g. a unique constraint on the anchor transaction id), (2) persist the `PaymentRecord` from `onBeforeSubmit` durably — if persisting throws, the SDK sends nothing — and (3) after any crash/restart call `withdrawals.recover(session, record)` before paying that transaction again. See the docs page *Payments, persistence & recovery*.
- **Withdrawal destination is anchor-declared.** SEP-1 has no field to pin the anchor's receiving account, so the SDK validates it (valid, not your own account, can hold the asset, memo present) and shows it for approval, but cannot independently prove it belongs to the anchor. Always use `approve` to show it to the user.
- **Amount chosen inside the interactive flow** cannot be compared with anything; `pay` then *requires* `approve`.
- **Horizon** is the only chain access (public SDF Horizon by default, configurable); its network passphrase is verified before use. Soroban/RPC and contract tokens are not supported.
- **Classic accounts only.** `C…` (contract/passkey) accounts get an explicit "needs SEP-45" error; SEP-45, Passkey Kit and Gaian are intentionally not implemented, but `classifyAccount`, `Session.authMethod`, the retained `stellar.toml` fields and the minimal `WalletAdapter` are the seams they will use.

## Discrepancies found in existing code (for the app team; nothing was changed there)

- `anchor-client` `toPhase` maps `no_market`, `too_small`, `too_large` (SEP-24 **terminal failures**) to "processing", so a customer would see a spinner forever. `phaseOf` here maps them to `failed`; a parity test reads `anchor-client/lib/anchor.ts` and fails if the two mappings drift beyond that list.
- `toPhase` maps `pending_user_transfer_complete` (withdrawal: payment received, funds ready to collect) to "awaiting_payment" and `pending_trust` (user must add a trustline) to "processing". Both look wrong for users; left identical here on purpose so the two stay in lock-step — fix them together.
- `anchor-client`'s `getTx` reads `amount_in` as an object (`.amount`) and a `destination_account` field. SEP-24 3.8.0 (and this SDK) uses string amounts and `to`/`from`. If a live Anchor Platform really returns objects, the SDK will fail loudly with `InvalidResponseError` instead of silently showing blanks — that is a B6 question to settle against a real anchor.
- SEP-24 defines 16 statuses incl. `on_hold`; unknown statuses are rejected, not guessed.
