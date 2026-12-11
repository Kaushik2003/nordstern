# @nordstern/sdk

TypeScript SDK for **Nordstern-provisioned Stellar anchors**.

> **Status: S1–S4 (discovery, indicative quotes, SEP-10 sessions). Private, unpublished.**
> SEP-24 deposit/withdrawal sessions and transaction tracking land in S5–S6.
> **Not yet verified against a live provisioned anchor** (pending); everything below is tested against in-process fakes built with stellar-sdk's own server-side SEP-10 code.

## Usage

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
