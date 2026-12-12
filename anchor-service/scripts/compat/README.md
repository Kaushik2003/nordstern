# Anchor Platform compatibility + SEP-45 passkey spike (testnet, scratch harness)

Re-runnable proof used for P0.1/P0.2. Paths inside the scripts assume a scratch dir `/tmp/p0` and a clean export in `/tmp/ci`; adjust as needed. Testnet only; never run against mainnet.

1. `node scripts/setup-testnet.mjs` in `/tmp/p0` (creates the ANCH asset + keys in `.env.testnet`; `up.sh` feeds them to `compose.yml`, so **no key is stored in the repo**).
2. `gen.mts` renders OUR real `config-gen` output (`SEP45_WEB_AUTH_CONTRACT_ID=<testnet web_auth contract>` turns SEP-45 on).
3. `docker build -t p0-biz anchor-template/business-server`, then `./up.sh stellar/anchor-platform:5.0.1`.
4. `node flow.mjs`: SEP-1/10, full SEP-24 deposit, full SEP-24 withdrawal (rate lock + treasury ledger on live Horizon). 12/12 on AP 4.5.0 and on 5.0.1 (with SEP-45/rpc mode on).
5. `passkey-spike/`: bundle `app.js` with esbuild (`smart-account-kit@0.11.1`), run `server.mjs` (proxies the AP and splits/reassembles the SEP-45 entry vector), then `drive.mjs` (headless Chrome + CDP virtual authenticator): deploys a passkey smart wallet, signs the SEP-45 entry with the passkey, POSTs it, receives a JWT whose `sub` is the wallet's C address.

Findings: AP 4.5.0 returns `authorizationEntries` (camelCase); 5.0.1 returns the spec's `authorization_entries`. Smart Account Kit 0.8.0 wallet WASM `c514d35e…`, WebAuthn verifier `CC7EKIHQ…` (testnet, from the kit's deployment manifest) and the web_auth contract `CD3LA6RK…` (from the AP docs) all worked on testnet on 2026-12-11. Testnet resets quarterly.
