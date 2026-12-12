# Demo video script (target 4:30 to 5:00, one take per segment, record segments separately)

Say "Stellar testnet, no real money" in the first 20 seconds and show the testnet badge. Never show a secret: crop the terminal, keep `.env` closed, use a throwaway testnet wallet.

## Before recording (10-minute checklist)
- [ ] Stack up per `demo/local/README.md` (`demo/local/up.sh`, then `demo/local/check.sh` once as a dry run). The marketing site nordstern.live is shown only as the project website, never as a deployment of this platform.
- [ ] Freighter (or another wallet) on **testnet**, funded with XLM and a **USDC (testnet issuer GBBD47…) trustline and about 10 testnet USDC**.
- [ ] A device with a passkey authenticator (Touch ID / Windows Hello / phone) for the smart-wallet segment; Chrome.
- [ ] Gaian sandbox credentials loaded **server-side** only; one payer wallet whose nationality is **not** Vietnamese (the sample QR is Vietnamese).
- [ ] Window layout: browser left, terminal right (font 16+). Do a full dry run; keep a pre-recorded 20-second clip of each live step as a fallback.

## Segments
| Time | Show | Say (short) | If it fails |
|---|---|---|---|
| 0:00-0:25 | Title card, then `docs/submission/ARCHITECTURE.md` diagram 1 | "Anchors are the on and off ramps of Stellar, and every business rebuilds the same stack. NordStern provisions a complete anchor in minutes and gives every app one typed SDK. Everything you will see is Stellar testnet." | static diagram only |
| 0:25-1:25 | **SDK**: terminal `npx tsx examples/local-demo.mts` (in `packages/sdk`): discover the anchor, compare quotes, validated SEP-10, SEP-24 start; then `demo/local/check.sh` B6 lines | "One call discovers anchors and compares quotes. Each quote carries an independent oracle reference so an app can tell when an anchor's rate looks wrong. The SDK validates every payment before the wallet signs: destination, asset issuer, exact amount, memo, network." | terminal: `npm run test:integration:sim` output |
| 1:25-2:10 | **Reflector**: operator console, Pricing page "Price oracle" card; then an order showing the price audit | "Reflector gives us an independent INR/USD and USDC reference. It never sets a price: it warns, or can pause new orders, if the anchor's rate is stale, jumps or depegs. Withdrawals lock their rate, so an outage can never reprice a customer." | `scripts` unit output `reflector-reader.test.ts` + screenshot |
| 2:10-3:20 | **Smart Account Kit**: terminal `demo/local/passkey/run.mjs` (headless virtual passkey: wallet deployed, SEP-45 challenge signed by the passkey, JWT `sub` = the `C...` address), then `node contract-deposit.mjs` (SEP-24 deposit lands at the contract address); open the wallet on stellar.expert | "No extension, no seed phrase: a passkey creates a Soroban smart wallet and SEP-45 logs in with it (in the product, gas is sponsored by a relayer; in this local run a throwaway key pays). The deposit lands at a contract address, and the wallet is linked to the profile with a proof the network itself verifies." | the evidence log in `docs/submission/EVIDENCE.md` |
| 3:20-4:20 | **Gaian**: `demo/local/gaian/run.sh --serve <your testnet G address>` serves the customer app; open the printed `/__login` URL, connect Freighter (testnet), paste the Vietnamese sample QR, quote with live countdown, exact USDC, fees, recipient, approve, status to *Delivered* | "Scan a foreign QR, see the exact USDC and the payment window, approve once. Gaian pays the recipient in dong. Behind it, every transaction is validated three times, the order is claimed before we call Gaian, and an unclear response is recovered by reading, never by retrying." | `demo/local/gaian/run.sh` (headless, 15 checks) output |
| 4:20-4:50 | Terminal: test counts (`npm test` summaries), mutation-check mention, the review queue screenshot | "500 business-server tests on a real Postgres, SDK tests, live end-to-end runs against Gaian's sandbox. If funds leave a wallet and the provider fails, we say plainly they may not be recoverable and route it to an audited review." | slide |
| 4:50-5:00 | Repo URL and "testnet only; production needs the checklist in `docs/runbooks/ReleaseReadiness.md`" | "Thank you." | |

## Talking points to keep honest
- Real: Stellar testnet, Soroban contracts, Anchor Platform 5.0.1, Reflector reads, Gaian sandbox with real testnet USDC, WebAuthn passkeys.
- Simulated: fiat rails and KYC in the local harness (labelled); no mainnet, no real money.
- Not claimed: production readiness. Open items are listed in `docs/runbooks/ReleaseReadiness.md`.
