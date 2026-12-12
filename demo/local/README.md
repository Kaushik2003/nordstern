# Local testnet demo (reproducible)

One real NordStern anchor on **Stellar testnet** on your machine, plus scripts that exercise every showcase item. Nothing is deployed anywhere and no real money is involved.

**You need:** Docker, Node 20+, internet (Stellar testnet Horizon, friendbot, Soroban RPC), Google Chrome for the passkey and Gaian browser runs. Gaian steps additionally need Gaian *sandbox* credentials (from the Gaian developer portal) in your environment.

```bash
demo/local/up.sh      # ~5 min first time: keys + ANCH asset (friendbot), anchor config, containers, aggregator, edge on :9000, registration
demo/local/check.sh   # ~3 min: B6 + SDK + Reflector + passkey/SEP-45 + SEP-45 deposit; evidence logs in demo/local/.demo/evidence/
demo/local/down.sh    # stop (keeps keys); down.sh --wipe removes containers, volumes and keys
```

## What `up.sh` builds

| Piece | How | Real or simulated |
|---|---|---|
| Testnet keys + `ANCH` asset | `anchor-service/scripts/setup-testnet.mjs` (friendbot) into git-ignored `demo/local/.demo/.env.testnet` | real testnet accounts |
| Anchor config (SEP-1 toml, Anchor Platform yaml, assets) | NordStern's own provisioner code, `anchor-service/control-plane/src/config-gen.ts`, SEP-45 on | real |
| Anchor Platform 5.0.1 + Postgres | Docker (`compose.yml`) | real |
| business-server (the money runtime) | built from `anchor-template/business-server` | real code; **mock** fiat deposit, KYC and payout, fixed INR rate (labelled) |
| aggregator (registry, quotes, routing) | host process on :3005, the anchor registered with the same payload the platform sends | real |
| edge on :9000 | `edge.mjs`, stands in for Traefik (path routing + CORS) so the anchor serves from one host | local stand-in |

## What `check.sh` runs

| Step | Proves |
|---|---|
| B6-1 `probe-anchor` | SEP-1 toml, CORS, SEP-10 challenge/token, SEP-24 info on the real Anchor Platform |
| B6-2 `registry-doctor` (dry run) | the registry's network matches what the anchor's toml serves |
| B6-3 SDK suites 01-03 | SDK discovery, strict SEP-10 validation, SEP-24 start/read/watch against the real anchor |
| SDK demo (`packages/sdk/examples/local-demo.mts`) | discover, compare quotes, session, deposit start |
| `flow.mjs` | SEP-24 deposit and withdrawal end to end on testnet (rate lock, treasury ledger, locked INR payout) |
| `reflector-demo.mts` + live test | Reflector oracle read and the price-guard verdicts, including stale/unavailable behaviour |
| `passkey/run.mjs` | passkey smart wallet deployed, SEP-45 challenge signed by the passkey, anchor JWT whose `sub` is the wallet's `C...` address |
| `contract-deposit.mjs` | SEP-24 deposit to that smart wallet via a Stellar Asset Contract transfer |

## Gaian "Pay abroad" (separate: needs sandbox credentials)

```bash
export GAIAN_SANDBOX_API_KEY=...  GAIAN_SANDBOX_SECRET_KEY=...    # server-side only; never printed, never sent to the browser
demo/local/gaian/run.sh     # ~8 min: throwaway testnet payer, customer app, business-server, headless browser, 15 checks
```
Browser to customer app to business-server to the **real Gaian sandbox** to **real Stellar testnet** (a test-only wallet seam signs for the throwaway payer; it is compiled out of every default build and refused for mainnet builds). The run pays a real testnet-USDC transaction and waits out a payment window to prove an expiring quote cannot be approved.

## Limits to know
- Fiat deposit, KYC and INR payout are **mock** adapters in this demo (the platform's production launch gate refuses them).
- The Reflector oracle contracts are read on **mainnet** (read-only simulation; nothing is signed or submitted) because the testnet fiat oracle has no INR feed.
- Testnet resets quarterly; the SEP-45 verifier contract id and Smart Account Kit contract hashes are testnet values and may need updating after a reset.
- The gasless relayer (`infrastructure/relayer`) is not part of this harness; the wallet deployment is paid by a throwaway funded key.
- `npm ci --legacy-peer-deps` is used for the customer app (its Dockerfile does the same).
