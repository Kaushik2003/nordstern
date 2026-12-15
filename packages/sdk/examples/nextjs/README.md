# @nordstern/sdk — Next.js + Freighter example (testnet)

A deliberately small app showing the whole SDK journey: **discover anchors → compare prices → sign in (SEP-10) → buy
(adding a trustline first if the account needs one) → sell (full approval dialog) → tracking → payment recovery.**

> Testnet only (the client never sets `allowMainnet`). **Not yet verified against a real provisioned anchor (B6 pending).**

## Run it

```bash
# 1. build the SDK it depends on (file:../..)
cd packages/sdk && npm install && npm run build

# 2a. no deployed stack? start the loopback DEV SIMULATOR (not a real anchor)
npm run dev:sim                                   # http://127.0.0.1:8787

# 2b. configure the app
cd examples/nextjs && npm install
cp .env.example .env.local                        # simulator values are in the comments; or your testnet aggregator URL
npm run dev                                       # http://localhost:3100
```

With the simulator, set `NEXT_PUBLIC_ENABLE_DEV_WALLET=1` to try the flow without a browser extension (a throwaway in-tab key;
**never enable in production**). With a real testnet stack: install Freighter and switch it to the **Test Network**.

## Files worth reading

| File | Pattern |
|---|---|
| `lib/wallets.ts` | Freighter v6 adapter: converts `{ error }` returns to exceptions; refuses to sign on the wrong network |
| `lib/payments-store.ts` | **Persist-before-send** via `onBeforeSubmit` (throws ⇒ the SDK sends nothing) |
| `components/ApprovalDialog.tsx` | Shows *every* summary field in full — payer, destination, amount, asset **and issuer**, memo, fee, network — with **Cancel** as the default focus |
| `components/TransactPanel.tsx` | `canReceive` check with an **Add trustline** button → start → watch (cancellable) → pay → typed error handling (`outcome_unknown` ⇒ "Do not pay again") |
| `components/RecoveryPanel.tsx` | `recover()` for records that survive a reload |
| `lib/describe-error.ts` | Branching on `err.code`, never on message text |

## Verified how

Driven end to end in a real browser (headless Chrome) against the simulator: CORS from `localhost:3100` to `127.0.0.1:8787` / `localhost:8787`,
SEP-10, a deposit that parks in `pending_trust` and completes after the trustline, a withdrawal through the approval dialog to `completed`,
and a recovery drill (payment lands but the response is lost and Horizon reads fail → "unknown, do NOT pay again" → record persisted first → `recover()` confirms).
That proves the **app and SDK over real HTTP**, not a real anchor.
