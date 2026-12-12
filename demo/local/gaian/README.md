# Browser-to-settlement e2e: "Pay abroad" (TESTNET + Gaian SANDBOX only)

Real browser (headless Chrome) → customer app → business-server → **real Gaian sandbox** → **real Stellar testnet**. A throwaway wallet signs through a test-only seam: the
key stays in the harness process; the page only sees `window.__NS_E2E_WALLET__`, which exists only in an image built with `NEXT_PUBLIC_E2E_WALLET=testnet` on testnet.
The harness refuses to sign anything except one testnet-USDC payment (<= 5 USDC). Nothing here can touch mainnet.

Run it with `demo/local/gaian/run.sh` (headless, 15 checks) or `demo/local/gaian/run.sh --serve <your testnet G address>` (leaves the stack up for a human demo; `KEEP=1 run.sh` runs the checks, then keeps the stack up so the payment can be seen in the operator console). See `demo/local/README.md`.
It checks: wallet connect, sandbox identity, QR parse, quote with a live countdown, exact USDC / recipient / fees / network / "may not be recoverable" shown, one wallet signature,
settlement by polling (no webhooks), the exact USDC leaving the wallet, the transaction on the **testnet** ledger, and that an expiring quote disables approval with a "do not pay" message and never asks for another signature.
