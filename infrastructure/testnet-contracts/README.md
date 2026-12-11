# Passkey / SEP-45 testnet contracts (repeatable after a reset)

Testnet resets roughly quarterly and wipes every contract. The passkey smart-wallet stack needs these on-chain:

| What | Needed for | Source |
|---|---|---|
| Smart-account WASM (uploaded, **not** deployed as a singleton; each wallet deploys its own instance) | every wallet | `OpenZeppelin/stellar-contracts@v0.8.0`, package `multisig-account-example` |
| WebAuthn verifier (singleton) | passkey signers | `multisig-webauthn-verifier-example` |
| Ed25519 verifier (singleton, optional) | Ed25519 recovery/backup signers | `multisig-ed25519-verifier-example` |
| SEP-45 `web_auth` verifier (singleton) | contract-account login (Anchor Platform `SEP45_WEB_AUTH_CONTRACT_ID`) | `stellar/sep45-reference`, `contracts/web_auth` |

`contracts.json` records the ids/hashes verified working on 2026-12-11. Those were published by the Smart Account Kit maintainers (`stellar/smart-account-kit/docs/deployments-stellar-accounts-0.8-*.md`) and the Anchor Platform docs, **not deployed by us**.

## After a testnet reset

1. `cd packages/sdk && node ../../infrastructure/testnet-contracts/check.mjs`. Exit 0 = nothing to do.
2. First check upstream: the kit maintainers normally redeploy and publish a new manifest in `smart-account-kit/docs/`. Copy the new ids/hashes into `contracts.json` and re-run the check.
3. If upstream has not, redeploy (needs the Stellar CLI and a funded testnet identity: `stellar keys generate --fund deployer --network testnet`):
   ```bash
   git clone --branch v0.8.0 https://github.com/OpenZeppelin/stellar-contracts && cd stellar-contracts
   stellar contract build --locked --optimize=true --package multisig-account-example
   stellar contract upload --wasm target/wasm32v1-none/release/multisig_account_example.optimized.wasm --source deployer --network testnet
   # the printed hash MUST equal the manifest hash (c514d35e…); a different hash means a different build: do not use it with the kit's default allow-lists
   stellar contract build --locked --optimize=true --package multisig-webauthn-verifier-example
   stellar contract deploy --wasm target/wasm32v1-none/release/multisig_webauthn_verifier_example.optimized.wasm --source deployer --network testnet   # → webauthnVerifier id
   # repeat for multisig-ed25519-verifier-example (optional)
   git clone https://github.com/stellar/sep45-reference && cd sep45-reference/contracts/web_auth
   stellar contract build && stellar contract deploy --wasm target/wasm32v1-none/release/web_auth.wasm --source deployer --network testnet   # → sep45WebAuth id
   ```
4. Update `contracts.json`, then wherever the ids are consumed:
   - Anchor Platform / control-plane: `SEP45_WEB_AUTH_CONTRACT_ID` (re-provision or restart the anchors so `stellar.toml` carries the new `WEB_AUTH_CONTRACT_ID`).
   - Frontends / SDK example: the `NEXT_PUBLIC_SMART_ACCOUNT_*` values (account wasm hash, WebAuthn verifier).
   - Relayer proxy: `ALLOWED_ACCOUNT_WASM_HASHES` / `ALLOWED_DEPLOY_WASM_HASHES` if the account hash changed.
5. Existing smart wallets are gone with the reset (testnet only): users create a new passkey wallet.

The relayer's channel accounts need no action (the proxy re-funds them through Friendbot after a reset). Anchor Platform database rows are unaffected.

## Assets and contract accounts

A contract (C…) account holds a classic asset as a **Stellar Asset Contract (SAC)** balance. Circle's USDC already has a SAC on testnet/mainnet. A founder-issued token (like our test asset `ANCH`) does **not** until someone deploys it once (`stellar contract asset deploy --asset ANCH:<issuer> --source <any funded key> --network testnet`, or the `createStellarAssetContract` operation); without it a deposit to a smart wallet fails at simulation with nothing sent. Provisioning does not do this yet (follow-up for custom-asset anchors); `anchor-service/scripts/compat/contract-deposit-live.mjs` deploys it for the harness.

Deposits to a C account cannot carry a memo (Soroban transactions have none): the business-server records the signed transaction's hash before sending and recovers by asking the chain about that hash.
