# Architecture (diagrams)

## 1. The platform at a glance
```mermaid
flowchart LR
  subgraph Founders
    FC[Founder console] --> PA[platform-api]
    AC[Admin console] --> PA
  end
  PA -->|provision| CP[control-plane<br/>Docker provisioner]
  PA -->|register| AGG[Aggregator<br/>registry, quotes, routing]
  CP -->|per anchor| STACK
  subgraph STACK[One anchor stack on Stellar testnet]
    AP[Anchor Platform 5.0.1<br/>SEP-1 10 12 24 45] <--> BIZ[Business server<br/>rates, KYC, payouts,<br/>QR payments]
    APP[Customer app] --> BIZ
    OPC[Operator console] --> BIZ
    DB[(Postgres per anchor)] --- BIZ
  end
  SDK[@nordstern/sdk<br/>any wallet or app] --> AGG
  SDK --> AP
  BIZ -. price reference .-> REF[Reflector oracle]
  BIZ -. QR payments .-> GAI[Gaian sandbox]
  APP -. passkey wallet gas .-> REL[Relayer gateway<br/>to OpenZeppelin relayer]
  AP --- STELLAR[(Stellar testnet<br/>Horizon + Soroban)]
```

## 2. SEP-24 deposit, with the price guard
```mermaid
sequenceDiagram
  participant W as Wallet / SDK
  participant AP as Anchor Platform
  participant B as Business server
  participant R as Reflector
  participant S as Stellar
  W->>AP: SEP-10 / SEP-45 login
  W->>AP: start SEP-24 deposit
  AP->>B: interactive page
  B->>B: anchor rate (the only executable price)
  B-->>R: read independent reference (never sets a price)
  R-->>B: INR/USDC reference
  B->>B: guard: warn / pause on stale, jump, depeg
  B->>B: customer pays INR, order is claimed once
  B->>S: treasury sends USDC (hash persisted BEFORE send)
  S-->>B: confirmed
  B->>AP: mark completed
```

## 3. Passkey smart wallet (Smart Account Kit + SEP-45)
```mermaid
sequenceDiagram
  participant U as User + passkey
  participant A as Customer app
  participant G as Relayer gateway
  participant S as Soroban (testnet)
  participant AP as Anchor Platform
  U->>A: create wallet
  A->>G: sponsored deploy (short-lived ticket, rate-limited)
  G->>S: deploy contract account C...
  A->>AP: SEP-45 challenge
  A->>A: validate challenge (contract, args, signature, expiry, footprint)
  U->>A: passkey signs the authorization entry
  A->>AP: signed entries to JWT
  AP-->>A: session for the C... account
  Note over A,S: deposits land as a SAC transfer to the contract account;<br/>recovery key and transfer-out keep funds from being stranded
```

## 4. Pay abroad by QR (Gaian) and its state machine
```mermaid
stateDiagram-v2
  [*] --> order_requested: claim BEFORE the provider call
  order_requested --> awaiting_payment: order created and validated
  order_requested --> order_unknown: timeout/5xx (never retried)
  order_unknown --> failed_unpaid: complete scans after expiry find nothing
  order_unknown --> needs_review: ambiguous or unresolved
  awaiting_payment --> expired_unpaid
  awaiting_payment --> submitting: signed tx re-validated, hash persisted
  submitting --> submitted
  submitting --> submit_unknown: resolved by hash lookup, never resubmitted
  submitted --> onchain_confirmed: ledger shows the exact payment
  submit_unknown --> onchain_confirmed
  onchain_confirmed --> verifying: provider asked ONLY now
  verifying --> processing
  processing --> completed
  processing --> needs_review: funds sent, provider failed
  completed --> [*]
```

## 5. Defence in depth for a provider-built transaction
```mermaid
flowchart LR
  P[Provider XDR] --> V1{Server validator}
  V1 --> V2{App / SDK re-check}
  V2 --> SIGN[Wallet signs]
  SIGN --> V3{Signed XDR: same hash,<br/>valid payer signature}
  V3 --> SUB[Submit]
  SUB --> L{Ledger shows the exact payment?}
  L -->|yes| VER[Ask provider to verify]
  L -->|no / mismatch| REV[Operator review]
```
