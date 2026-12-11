# @nordstern/sdk

TypeScript SDK for **Nordstern-provisioned Stellar anchors**.

> **Status: foundation only (S1–S2). Private, unpublished, not usable end-to-end yet.**
> Anchor discovery, quotes, SEP-10 auth, SEP-24 sessions and transaction tracking land in S3–S6.

## What exists today

| Module | What it gives you |
|---|---|
| `assets` | Issuer-qualified asset identity (`stellar:USDC:G…`, `stellar:native`, `iso4217:INR`). A ticker is never an identity; issuers are strkey-validated. |
| `money` | Amounts are **decimal strings** (numbers are rejected). 7 decimals for Stellar assets, 2 for fiat, int64 ceiling enforced, exact comparison via bignumber.js. |
| `errors` | Typed errors with stable `code`s, sanitized by construction (no headers, bodies, tokens or query strings). |
| `config` | `testnet` by default; `mainnet` needs `allowMainnet: true`. |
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
