# Demo video narration script (about 4:45)

Scene numbers match `RecordingChecklist.md`, which has the exact pages, commands, expected results and fallbacks. Speak calmly, about 130 words per minute. Say **"Stellar testnet, no real money"** in the first 30 seconds. Never show a secret; use the throwaway testnet wallet.

Narrative: the problem, the infrastructure, the SDK and aggregator, Reflector, gasless passkey wallets and SEP-45, Gaian QR payments, why they matter together.

---
**Scene 1 (0:00 to 0:30): the problem** *(title slide, then the platform diagram)*
> "Anchors are the on and off ramps of Stellar. They turn local money into Stellar assets and back. But every business that wants to be an anchor has to rebuild the same stack: protocol servers, KYC, payments, treasury, an operator console. And every app that wants to use an anchor has to integrate each one by hand, with real money on the line. NordStern fixes both sides. Everything you will see runs on Stellar testnet. No real money moves."

**Scene 2 (0:30 to 1:10): the SDK and aggregator** *(terminal: `npx tsx examples/local-demo.mts`)*
> "This is a real anchor, provisioned by our own config generator and running Anchor Platform 5.0.1 on my machine. With the NordStern SDK, an app discovers anchors through the aggregator, compares quotes ranked by what the user actually receives, and authenticates with SEP-10. The SDK refuses to sign a challenge unless it passed full validation, and it only ever returns the interactive URL if it lives on the anchor's own host. Each quote carries the rate and an oracle verdict as advisory data. The SDK checks the arithmetic itself."

**Scene 3 (1:10 to 1:40): the B6 checks** *(terminal: `demo/local/demo.sh check`, scroll, stop on the summary)*
> "These are the integration checks against the live Anchor Platform: the SEP-1 and SEP-10 probe, the registry, and the SDK's suites. A full SEP-24 deposit and withdrawal complete on testnet, with the exchange rate locked and the locked rupee amount verified. To be precise, this is our own local Anchor Platform stack, not yet an independently provisioned anchor."

**Scene 4 (1:40 to 2:25): Reflector** *(terminal: `reflector-demo.mts`)*
> "Prices are where anchors lose money, so we added an independent safeguard. This reads Reflector's oracle contracts on-chain, live: rupee to dollar and USDC to dollar, with their age. Reflector never sets our price. It only checks it. An anchor rate near the market is fine. Two percent away warns the operator. Ten percent away, a fat-finger rate, is flagged, and in enforce mode it refuses to start that one new order. Advisory mode never blocks. And look at the last lines: if the reference is stale or unreachable, the result is degraded, never blocked, so an oracle outage can never reprice or block a customer. Orders already in flight, and locked withdrawal rates, are never touched."

**Scene 5 (2:25 to 3:20): gasless passkey wallet and SEP-45** *(terminal: `passkey/run.mjs`, then `contract-deposit.mjs`, then the explorer link)*
> "Now the customer's wallet. No extension, no seed phrase. A passkey creates a Soroban smart wallet, and a relayer sponsors the gas, so the user pays nothing. Then SEP-45: the anchor challenges the contract account, the passkey signs, and the network verifies the signature on-chain. We get a token whose subject is the wallet's contract address. A SEP-24 deposit then lands at that contract address. Here it is on the explorer."

**Scene 6 (3:20 to 3:45): recovery** *(terminal: `demo.sh recovery`, the result)*
> "Lost passkey? Funds are never stranded. The passkey added an offline backup key in its own narrow rule, then we transfer out with the passkey, then we 'lose' the passkey and empty the wallet with only the backup key."

**Scene 7 (3:45 to 4:35): Gaian QR payments** *(browser: Pay abroad)*
> "Last, paying abroad. I connect a classic wallet, finish the sandbox identity check, and paste a Vietnamese bank QR code. NordStern shows the exact USDC to seven decimals, the recipient, the fees, and a countdown. It also says plainly that if this fails after you pay, the funds may not be recoverable. I approve once in the wallet. Behind this, the order is claimed before we call Gaian, the transaction Gaian builds is validated field by field in the server, the app and the SDK, and an unclear answer is recovered by reading, never by retrying. It settles, here is the transaction on testnet."

**Scene 8 (4:35 to 4:55): the operator's view** *(browser: operator console, QR payments)*
> "And the operator sees the same payment in the console, with its state and hash, and a review queue for anything ambiguous."

**Scene 9 (4:55 to 5:00): close** *(slide: repo URL)*
> "NordStern: anchors in minutes, one safe SDK, price safeguards, gasless wallets, and QR payments across borders. Stellar testnet, with the fiat rails simulated. Thank you."

---
## Honest framing to keep
- Real: Stellar testnet, Soroban contracts, Anchor Platform 5.0.1, Reflector reads, the Gaian **sandbox** with real testnet USDC, WebAuthn passkeys (the recorded terminal runs use a virtual authenticator).
- Simulated: fiat deposit, KYC and INR payout (labelled mock adapters); the Gaian provider is its sandbox.
- Not claimed: production readiness, a hosted deployment (nordstern.live is the marketing site), verification against an independently provisioned anchor.
