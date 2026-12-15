# NordStern against established products (December 2026)

What comparable products show their users, and whether this repository has it. Sources are the providers' public documentation; nothing here was tested against their live services.

| What others offer | Seen at | NordStern today | Action |
|---|---|---|---|
| A quote that expires, with the exact amount, fees and time left before anything is signed | Stripe onramp quotes, Transak quotes | Yes: Pay abroad shows exact USDC to 7 places, fees, a countdown, and disables approval after expiry. Sell locks a rate for a set window. | Keep |
| Status after the payment, with a page to come back to | MoonPay transaction tracker, Stripe session webhooks | Yes: receipt page per transfer, Activity list, status polling | Keep |
| A clear word for a compliance hold | SEP-24 `on_hold` | Was shown as "Processing" | **Done:** shows "In review" |
| Limits shown before the customer starts | MoonPay limits endpoint | Yes: minimum and maximum deposit | Keep |
| KYC data passed in so the customer does not type it twice | SEP-24 with SEP-9 fields | Partly: identity results are reused, the wallet cannot pre-fill | Later |
| Opening the hosted flow in a popup when a wallet cannot embed it | Stellar SEP-24 guidance | Customer app opens a payment window; hosted pages allow embedding | Keep; decide anti-framing with wallets |
| API keys shown once, scoped, revocable | Bridge, Circle Mint | Console shows keys once with scopes; the server does not yet check keys on requests | Later: enforce keys |
| A log of API requests in the dashboard | Circle Mint (Developer, Logs) | Not built. Requests are logged server-side with a request id | Later |
| Webhook subscriptions and a delivery log, including in sandbox | Circle Mint, Bridge | Console page says "Not available yet" | Later |
| Honest system health | Common | Database and Horizon were real; worker was hard-coded "up" | **Done:** worker health now comes from the poller's last round |
| A public status page | Common | Removed: the old one was hard-coded | Later, only with real checks |
| Telling the customer when a transfer completes (email or push) | MoonPay, Transak | Wallet is told; no email to the customer | Later |

## Sources
- [Stripe crypto onramp quotes](https://docs.stripe.com/crypto/quotes-api) and [embedded onramp](https://docs.stripe.com/crypto/onramp/embedded-overview)
- [MoonPay on-ramp design guide](https://dev.moonpay.com/widget/on-ramp/design-guide.md)
- [Transak documentation](https://docs.transak.com/llms-full.txt)
- [Circle Mint API keys](https://developers.circle.com/circle-mint/api-keys) and [developer tools](https://www.circle.com/blog/expanding-our-developer-tools-in-circle-account)
- [Bridge sandbox](https://apidocs.bridge.xyz/get-started/introduction/quick-start/setting-up-sandbox)
- [SEP-24](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md) and [Stellar wallet SEP-24 guide](https://developers.stellar.org/docs/build/apps/wallet/sep24)
