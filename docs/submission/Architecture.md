# Architecture (diagrams)

All diagrams are Mermaid (they render on GitHub). Everything shown runs on **Stellar testnet**. Boxes marked *mock* are simulated rails in the demo; Gaian is its *sandbox*.

1. [The platform at a glance](#1-the-platform-at-a-glance)
2. [Multi-tenant anchor provisioning](#2-multi-tenant-anchor-provisioning)
3. [SDK and aggregator](#3-sdk-and-aggregator)
4. [Reflector price verification](#4-reflector-price-verification)
5. [Passkey wallet: authentication and deposit lifecycle](#5-passkey-wallet-authentication-and-deposit-lifecycle)
6. [Gaian international QR payment lifecycle](#6-gaian-international-qr-payment-lifecycle)
7. [Defence in depth for a provider-built transaction](#7-defence-in-depth-for-a-provider-built-transaction)
8. [The local demo topology](#8-the-local-demo-topology)

## 1. The platform at a glance
```mermaid
flowchart LR
  subgraph Founders[Platform plane, shared]
    FC[Founder console] --> PA[platform-api<br/>applications, approval, launch gate]
    AC[Admin console] --> PA
    PA -->|provision| CP[control-plane<br/>Docker provisioner]
    PA -->|register anchor| AGG[Aggregator<br/>registry, quotes, routing]
  end
  CP -->|creates one per anchor| STACK
  subgraph STACK[One isolated anchor stack]
    AP[Anchor Platform 5.0.1<br/>SEP-1, 10, 12, 24, 45] <--> BIZ[Business server<br/>the money runtime]
    APP[Customer app] --> BIZ
    OPC[Operator console] --> BIZ
    DB[(Postgres per anchor)] --- BIZ
  end
  SDK[@nordstern/sdk<br/>any wallet or app] --> AGG
  SDK --> AP
  BIZ -. price reference .-> REF[Reflector oracle<br/>read-only]
  BIZ -. QR payments .-> GAI[Gaian sandbox]
  APP -. gasless wallet creation .-> REL[Relayer gateway<br/>to OpenZeppelin relayer]
  AP --- STELLAR[(Stellar testnet<br/>Horizon + Soroban RPC)]
  BIZ --- STELLAR
```

## 2. Multi-tenant anchor provisioning
Each business gets its own keys, asset, database, configuration and containers. The control-plane holds the Docker socket; secrets never go in the database.
```mermaid
sequenceDiagram
  autonumber
  participant F as Founder
  participant PA as platform-api
  participant AD as Admin
  participant CP as control-plane
  participant SS as Secret store<br/>(Secrets Manager / LocalStack)
  participant ST as Stellar testnet
  participant D as Docker engine
  participant AG as Aggregator
  F->>PA: apply (organisation, asset, rails)
  AD->>PA: review and approve
  PA->>PA: launch gate: real KYC provider and real on-ramp credentials required (mock rails refused)
  PA->>CP: provision(slug)
  CP->>CP: generate issuer, distribution and SEP-10 signing keys
  CP->>SS: store secrets, encrypted under the master key
  CP->>ST: fund (friendbot on testnet), create asset, trustline, issue supply
  CP->>CP: create per-anchor database and render config (config-gen.ts):<br/>anchor-platform.yaml, stellar.toml, assets.yaml (+ SEP-45 when enabled)
  CP->>D: start Anchor Platform, business server, customer app, operator console behind the reverse proxy
  PA->>AG: register anchor (id, domain, network, assets with issuer) using a service secret
  AG-->>PA: registered (routable after the first health poll)
```
The local demo runs the `config-gen.ts` step for real and registers the anchor the same way (`demo/local/up.sh`); the founder and admin consoles and the launch gate need the full platform stack with real KYC and payment credentials, which the demo does not use.

## 3. SDK and aggregator
```mermaid
sequenceDiagram
  autonumber
  participant App as App using @nordstern/sdk
  participant AG as Aggregator (/v1)
  participant BS as Anchor business server
  participant AN as Anchor (Anchor Platform)
  participant W as Wallet adapter
  App->>AG: anchors.list(asset, rail)
  AG-->>App: anchors with homeDomain and issuer-qualified assets (network verified)
  App->>AG: quotes.compare(side, amount, asset, rail)
  AG->>BS: ask each anchor for its rate and fees
  BS-->>AG: rate, fee, reference and guard verdict (advisory metadata)
  AG-->>App: indicative quotes, never binding, ranked by what you net-receive
  Note over App: the SDK re-checks arithmetic, side, asset issuer and amount
  App->>AN: GET stellar.toml, SEP-10 challenge
  App->>W: sign only if the challenge passed full validation
  W-->>App: signed challenge
  App->>AN: SEP-10 token, then SEP-24 start (deposit or withdrawal)
  AN-->>App: interactive URL on the anchor's own host (validated)
  App->>AN: transactions.watch / waitForTerminal
  Note over App,W: withdrawals.pay builds the payment locally, verifies it,<br/>the wallet only signs; an uncertain submit is never retried
```

## 4. Reflector price verification
Reflector is a **reference only**. It never sets or replaces a price.
```mermaid
flowchart TD
  A[New quote or withdrawal rate lock<br/>anchor's own INR per USDC] --> B[ReflectorReader<br/>read-only Soroban simulation]
  B --> C[Fiat oracle: INR/USD<br/>CEX/DEX oracle: USDC/USD]
  C --> D{Reference usable?<br/>contracts validated, fresh under 10 min}
  D -- no: unavailable, stale, malformed --> DEG[status DEGRADED<br/>flow proceeds, never warns or blocks on price]
  D -- yes --> E[Compare: deviation in bps,<br/>USDC depeg, one-tick jump]
  E -- within thresholds --> OK[status OK]
  E -- over warn threshold --> W[status WARN, shown to the operator]
  E -- over block threshold --> M{Mode}
  M -- advisory default --> W2[status BLOCK level, but nothing is blocked]
  M -- enforce --> BL[refuse to START this one new order<br/>recorded in the price audit]
  OK --> L[(audit trail)]
  W --> L
  BL --> L
  X[Existing transactions and locked withdrawal rates] -. never touched by the guard .- BL
```

## 5. Passkey wallet: authentication and deposit lifecycle
```mermaid
sequenceDiagram
  autonumber
  participant U as User with a passkey
  participant K as Smart Account Kit (browser)
  participant R as Relayer gateway
  participant S as Soroban (wallet contract C...)
  participant AN as Anchor Platform
  participant BS as Business server
  U->>K: create wallet (WebAuthn)
  K->>R: deploy wallet contract (gas sponsored)
  R->>S: submit
  S-->>K: wallet C... address
  K->>AN: SEP-45 challenge for C...
  AN-->>K: authorization entries (web_auth contract)
  U->>K: sign the entry with the passkey
  K->>AN: signed entries
  AN->>S: verify (wallet contract checks the passkey signature on chain)
  AN-->>K: JWT, sub is the C... address
  K->>AN: SEP-24 deposit for C...
  AN->>BS: interactive deposit (fiat rail is mock in the demo)
  BS->>S: treasury sends the asset to C... (Stellar Asset Contract transfer)
  S-->>K: balance at the contract address, deposit completed
  Note over U,S: Recovery: the passkey adds an offline Ed25519 backup signer in a<br/>token-scoped rule. If the passkey is lost, that signer alone can move the asset out.
```

## 6. Gaian international QR payment lifecycle
```mermaid
sequenceDiagram
  autonumber
  participant U as Customer + classic Stellar wallet
  participant APP as Customer app /pay
  participant BS as Business server
  participant G as Gaian (sandbox)
  participant ST as Stellar testnet
  U->>APP: connect wallet (linked and proven)
  APP->>BS: identity (sandbox KYC), data goes to the provider, not stored here
  U->>APP: paste or scan a supported QR (e.g. Vietnam)
  APP->>BS: quote
  BS->>G: quote (rate, fees, expiry)
  G-->>BS: exact USDC amount and payment window
  BS-->>APP: review: amount to 7 decimals, recipient, bank, fees, countdown, "may not be recoverable" notice
  U->>APP: approve once
  APP->>BS: order (claimed durably BEFORE the provider call)
  BS->>G: create order
  G-->>BS: payment instructions: provider-built transaction
  BS->>BS: validate every field (network, payer, issuer, destination, amount, memo, fee, time bounds)
  BS-->>APP: transaction to sign
  APP->>APP: validates again, then the wallet signs
  APP->>ST: submit (hash persisted before submit)
  BS->>ST: confirm the transaction on the ledger
  BS->>G: verify (only after the ledger confirms)
  G-->>BS: settled
  BS-->>APP: delivered; visible in the operator console
```
```mermaid
stateDiagram-v2
  [*] --> order_requested: customer approves, claimed durably BEFORE the provider call
  order_requested --> awaiting_payment: provider order created
  order_requested --> order_unknown: ambiguous response, recovered by reading, never retried
  order_requested --> rejected: provider refuses
  order_unknown --> awaiting_payment: order found by reading
  order_unknown --> failed_unpaid: not found, nothing was paid
  awaiting_payment --> submitting: wallet signed, hash persisted first
  awaiting_payment --> expired_unpaid: window passes, approval already disabled
  submitting --> submitted
  submitting --> submit_unknown: ambiguous submit, resolved by reading the ledger
  submit_unknown --> submitting
  submitted --> onchain_confirmed: ledger confirms the exact payment
  onchain_confirmed --> verifying: provider verify, once
  verifying --> processing
  processing --> completed
  verifying --> needs_review: terminal provider failure, funds may not be recoverable
  completed --> [*]
  needs_review --> resolved: operator decision, audited
```

## 7. Defence in depth for a provider-built transaction
```mermaid
flowchart LR
  P[Provider returns a transaction] --> V1[Server validator<br/>network, payer, issuer, destination,<br/>exact amount, memo, fee, time bounds]
  V1 --> V2[Customer app validator<br/>same rules, vendored copy, drift-checked in CI]
  V2 --> V3[SDK validator<br/>same rules, generated copy]
  V3 --> SIGN[Wallet shows and signs]
  SIGN --> V4[Server re-validates the signed envelope before submit]
  V4 --> SUB[Submit, persist hash first]
  SUB --> CONF[Confirm on ledger, then and only then ask the provider to verify]
```

## 8. The local demo topology
```mermaid
flowchart LR
  subgraph Docker[Docker compose: nordstern-demo]
    DB[(Postgres)]
    AP[Anchor Platform 5.0.1<br/>:8080 / :8085]
    BS[business-server :3000<br/>mock fiat, KYC, payout]
  end
  EDGE[edge :9000<br/>stands in for the reverse proxy] --> AP
  EDGE --> BS
  AGG[aggregator :3005] --> BS
  AGG --> EDGE
  REL[relayer :8787 optional] -.-> STELLAR
  CHK[check.sh: probe, B6 suites, SDK demo,<br/>flow, Reflector, passkey, recovery] --> EDGE
  CHK --> AGG
  GAI[gaian/run.sh<br/>own business server :3100, customer app :3001,<br/>edge :9100, console :3102] -.-> GSB[Gaian sandbox]
  AP --- STELLAR[(Stellar testnet)]
  GAI --- STELLAR
```
