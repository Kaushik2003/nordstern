# Anchor Platform compatibility notes and the wallet-proof live check (testnet)

The reproducible demo harness that grew out of this scratch work now lives in **`demo/local/`** (anchor stack, B6 checks, SDK, Reflector, passkey + SEP-45, gasless relayer, backup-signer recovery, Gaian). Use that.

What remains here:
- `passkey-spike/proof-live.mts` (+ `proof.js`, `buffer-shim.js`): a real passkey smart wallet proves ownership through the identity service's contract-wallet proof, verified by the network (see `apps/docs/content/docs/engineering/passkey-wallets.mdx`). Needs puppeteer-core and esbuild; testnet only.

Findings recorded while building the harness (all on testnet, 2026-12-11):
- Anchor Platform 4.5.0 returns SEP-45 `authorizationEntries` (camelCase); 5.0.1 returns the spec's `authorization_entries`. This repo targets 5.0.1.
- With SEP-45 on, the whole Anchor Platform (including the SEP-24 payment observer) runs against Soroban RPC (`stellar_network.type: rpc`); observation still works.
- Smart Account Kit 0.8.0 wallet WASM `c514d35e...`, WebAuthn verifier `CC7EKIHQ...` (from the kit's deployment manifest) and the `web_auth` contract `CD3LA6RK...` (from the Anchor Platform docs) all worked on testnet. Testnet resets quarterly: re-check these ids after a reset.
- Current networks emit V2 address credentials in Soroban auth entries; the stellar-sdk 13 xdr cannot decode them, so code that signs those entries uses the kit's own newer SDK.
