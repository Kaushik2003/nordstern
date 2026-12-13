# Evidence: what was run, what it printed, and how to reproduce it

Run on **2026-12-12** against the local demo stack (`demo/local`, Stellar **testnet**) and the Gaian **sandbox**. Nothing here touched mainnet or real money. Reproduce with `demo/local/demo.sh up --with-relayer`, `demo/local/demo.sh check`, `demo/local/demo.sh recovery` and `demo/local/demo.sh gaian`. Terminal screenshots are real output rendered to images (`docs/submission/screenshots/`); the full logs are written by `check.sh` to `demo/local/.demo/evidence/` (git-ignored, regenerated on every run).

Status words: **Demonstrated** = executed live and passed; **Implemented** = code and automated tests exist but it was not executed live here; **Simulated** = runs against a labelled mock or simulator; **Blocked** = could not be done, with the reason.

## Capability matrix

### A. Anchor infrastructure-as-a-service
| Item | Status | What exactly |
|---|---|---|
| Anchor configuration and provisioning | **Demonstrated (partial)** | `up.sh` creates testnet keys and the `ANCH` asset (friendbot), renders the anchor's config with NordStern's own provisioner code (`config-gen.ts`, SEP-45 on), starts Anchor Platform 5.0.1 + business server + Postgres, registers the anchor in the aggregator with the payload the platform sends. |
| Multi-tenant orchestration (control-plane starting containers per anchor behind Traefik) | **Implemented, not run** | Needs the full platform stack. Not attempted here: the platform compose file publishes Postgres on 5432, which another local Postgres already holds, and the launch gate requires real DIDIT and Razorpay credentials and Resend email by design. |
| Founder and admin workflows | **Implemented, not run; Blocked** | Same reason (real KYC/payment/email credentials are required to launch an anchor; mock rails are refused on purpose). |
| Asset and anchor discovery | **Demonstrated** | `GET /v1/anchors` lists the registered anchor with its issuer-qualified asset; `registry-doctor` confirms network `testnet`. |
| Customer-facing application | **Demonstrated** | The customer app's "Pay abroad" flow (screenshots below). The Buy/Sell screens were not exercised in this harness. |
| Operator monitoring | **Demonstrated** | The operator console's QR payments page shows the settled payment with state and transaction hash (screenshot below). Login uses a clearly labelled local identity stub because the harness does not run platform-api. |

### B. `@nordstern/sdk`
| Item | Status | What exactly |
|---|---|---|
| Anchor discovery, quote comparison | **Demonstrated** | `examples/local-demo.mts`. One anchor is registered, so ranking is trivial live; the ranking logic is covered by the SDK's unit tests. |
| SEP-10 authentication | **Demonstrated** | Challenge fully validated before signing; B6 suite 02 passes. |
| Deposit | **Demonstrated** | SDK start, mock fiat page completed over HTTP, deposit tracked to `completed`, asset received on-chain (6/6 in `local-deposit-withdrawal.mts`). |
| Withdrawal (anchor side) | **Demonstrated** | `flow.mjs`: rate lock, treasury ledger, observed on-chain payment, locked INR payout (mock rail), `amount_out` = locked INR. 12/12. |
| Withdrawal payment through the SDK | **Blocked (finding F1)** | Anchor Platform 5.0.1 does not expose the locked `amount_in` and `withdraw_anchor_account`; the SDK **safely refuses to pay and sends nothing**. The fix (write the locked terms back to the Anchor Platform) was deferred past the hackathon. |
| Transaction tracking | **Demonstrated** | `transactions.waitForTerminal` / `waitForStatus` against the real anchor. |
| Payment recovery after a crash | **Simulated / Implemented** | Proven by the SDK suites and `npm run test:integration:sim` (loopback simulator, explicitly *not* B6). Not run against the real anchor because of F1. |
| Essential B6 against the local stack | **Demonstrated** | Probe 13/13, registry doctor, suites 01-03 (11 tests). This is **our own** stack, not an independently provisioned anchor. |

### C. Reflector
| Item | Status | What exactly |
|---|---|---|
| Actual on-chain reference prices | **Demonstrated** | Live read-only simulation of Reflector's fiat and CEX/DEX oracle contracts (below). |
| Deviation and freshness | **Demonstrated** | Deviation in bps and the reference age are printed. |
| Advisory and enforce modes | **Demonstrated** | Real guard policy evaluated against the live reference: advisory never blocks; enforce blocks only on positive evidence. |
| Stale-price and depeg scenarios | **Demonstrated with labelled fault injection** | Stale (5000 s) and unavailable references degrade to "no opinion"; a 1.5% USDC depeg and a 5% INR/USD jump are *injected* into the live reference. |
| Existing transactions unaffected | **Demonstrated (automated test)** | Business-server test "after locking, reloads show the SAME terms even with the feed down and the oracle contradicting it" is run by `check.sh`. |
| Guard wired into the demo anchor's own quotes | **Not applicable by design** | The demo asset is `ANCH` with a fixed mock rate, so quotes report `guard: not_applicable`; the guard applies to a USDC anchor with a market rate. |

### D. Smart Account Kit
| Item | Status | What exactly |
|---|---|---|
| Gasless passkey wallet creation | **Demonstrated** | Sponsored by the relayer (`mode: GASLESS`); headless Chrome with a virtual WebAuthn authenticator. |
| SEP-45 authentication | **Demonstrated** | The passkey signs the challenge entry; the anchor's JWT `sub` equals the wallet's contract address. |
| SEP-24 deposit into the smart wallet | **Demonstrated** | 8/8: the treasury's Stellar Asset Contract transfer lands at the `C...` address, a repeated release does not pay twice. |
| Transaction tracking | **Demonstrated** | The AP transaction reaches `completed`; the balance is read via the asset contract. |
| Backup signer and recovery; transfer-out | **Demonstrated** | 9/9: offline Ed25519 backup key added in a token-scoped rule, passkey transfer-out, then the passkey is "lost" and the wallet is emptied with the backup key alone. |
| Customer-app passkey screens | **Implemented, not run here** | They need platform-api (identity); the SDK example app and the headless runs exercise the same kit. |

### E. Gaian
| Item | Status | What exactly |
|---|---|---|
| Connect a classic wallet; sandbox identity; parse a QR; quote; review and expiry; sign and submit the testnet transaction; track to completion | **Demonstrated** | Headless browser against the real customer app, real business server, **real Gaian sandbox** and **real Stellar testnet**: 15/15 checks (below). The wallet is a throwaway key behind a test-only seam that is compiled out of every default build. |
| Display in the operator console | **Demonstrated** | Screenshot below. |
| Human run with Freighter | **Not run by us** | `demo.sh gaian --serve <address>` prepares it; it needs your wallet. |
| Real fiat to a real recipient | **Not applicable** | Gaian sandbox only. |

## Real output

### Essential checks (`demo/local/demo.sh check`): 12 passed, 0 failed
![check.sh summary](screenshots/01-check-sh-summary.png)

### B6 against the Anchor Platform: probe 13/13
![anchor probe](screenshots/02-b6-anchor-probe.png)

### SDK: discover, compare quotes, SEP-10, SEP-24 start
![SDK demo](screenshots/03-sdk-discover-compare-session.png)

### SEP-24 deposit and withdrawal (12/12). The withdrawal's on-chain payment: `ed0bbff955194749a5f1d65c4625d0263f46c558baa771e830670b2d1c9499d2`
![flow](screenshots/08-sep24-deposit-withdrawal-flow.png)

### Reflector: live reference, guard verdicts, labelled fault injection
![Reflector](screenshots/04-reflector-guard.png)

### Passkey smart wallet, SEP-45, gasless: wallet `CBNQYUJPQAZYRTFBBRBZAMBQXUDXJOJ5EMX4UI5XNMJASSIY3UJJYNOE`
![passkey](screenshots/05-passkey-sep45-gasless.png)
![deposit to the smart wallet](screenshots/06-sep45-deposit-to-smart-wallet.png)

### Backup signer and lost-passkey recovery: wallet `CBSBZLGYXXVDTTOOOA2HL2HWC2GMC36DQ4IRKX6IHB5N6JOPFGDW2CA4`
![recovery](screenshots/07-backup-signer-recovery.png)

### Gaian "Pay abroad": 15/15 (headless browser to settlement)
Headless Chrome drives the real customer app against the real business server, the **real Gaian sandbox** and **real Stellar testnet**: **15/15 checks** (wallet connected, sandbox identity, QR parsed, quote with a live countdown, exact USDC and fees and the "may not be recoverable" notice shown, one wallet signature, settlement by polling, the exact USDC leaving the payer, the transaction on the testnet ledger, and an expiring quote that cannot be approved and never asks for a second signature).

Settled payment: **2.1313699 USDC** to the sandbox QR recipient (50,000 VND), memo `014ce386af79`, testnet ledger 6208886, transaction
`e76cf0cc35720c24e2d0d2ec7b54a97f17a4960483bbb8ad4569f7d086012083` ([stellar.expert](https://stellar.expert/explorer/testnet/tx/e76cf0cc35720c24e2d0d2ec7b54a97f17a4960483bbb8ad4569f7d086012083)). Horizon confirms: successful, one `payment` of USDC (issuer `GBBD47IF...`) to the provider's address.

![review](screenshots/app-2-review-exact-usdc-and-window.png)
![delivered](screenshots/app-3-payment-completed.png)
![expired](screenshots/app-4-expired-quote-cannot-be-approved.png)

### Operator console (labelled identity stub): the same payment, and the Reflector card
![console QR payments](screenshots/console-qr-payments.png)
The Pricing page shows the live "Price oracle (Reflector)" card: the anchor's rate, the Reflector reference (mainnet data, with its age), the difference in bps, the mode, and the audited configuration form.
![console pricing and price oracle](screenshots/console-pricing.png)

### SDK example app (Next.js, dev wallet): discover, compare, SEP-10
![SDK example app](screenshots/09-sdk-example-app.png)

## Findings recorded honestly
0. **F4 and F5 (labels fixed; fees not implemented).** The operator console labelled enforced deposit limits in rupees (they are USDC), and showed fees, limits and thresholds as live although the money runtime applies none of them except the deposit minimum and maximum. The page now says exactly what is enforced. See `docs/runbooks/B6-LiveIntegration.md`.
0. **F3 (fixed locally; decision needed for real anchors).** Clicking through a provisioned anchor showed customers being asked to re-verify KYC after 5 minutes: a testing default that the provisioner never overrode. The control-plane now forwards a configurable validity window; the right value for a real anchor is a compliance decision. See `docs/runbooks/B6-LiveIntegration.md`.
0. **F2 (fixed).** Testing an anchor provisioned by the platform (not the local demo) showed the provisioner's routing shadowed the SEP-24 status endpoint with the more-info page, so wallets and the SDK could not read a transaction's status. Fixed and covered by a regression test; see `docs/runbooks/B6-LiveIntegration.md`.
1. **F1 (Anchor Platform amount sync).** See `docs/runbooks/B6-LiveIntegration.md`. The SDK refuses (safely) to pay a withdrawal that the Anchor Platform 5.0.1 does not fully describe. Deferred past the hackathon.
2. The founder/admin consoles and the multi-tenant orchestrator were not run end to end (real credentials are required by design; the platform compose file also needs host port 5432, which was taken on the recording machine).
3. Reflector is read on mainnet (read-only) because the testnet fiat oracle has no INR feed.
4. Everything marked *Simulated* uses mock fiat, KYC and payout rails; Gaian is a sandbox.
