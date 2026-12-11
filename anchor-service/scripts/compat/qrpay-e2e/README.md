# Browser-to-settlement e2e: "Pay abroad" (TESTNET + Gaian SANDBOX only)

Real browser (headless Chrome) → customer app → business-server → **real Gaian sandbox** → **real Stellar testnet**. A throwaway wallet signs through a test-only seam: the
key stays in the harness process; the page only sees `window.__NS_E2E_WALLET__`, which exists only in an image built with `NEXT_PUBLIC_E2E_WALLET=testnet` on testnet.
The harness refuses to sign anything except one testnet-USDC payment (<= 5 USDC). Nothing here can touch mainnet.

```bash
# 1. a throwaway payer with ~20 testnet USDC (friendbot + testnet DEX); writes /tmp/qrpay-e2e-state.json (git-ignored location)
node prepare-wallet.mjs
# 2. stack: Postgres, business-server (QRPAY_ENABLED=true QRPAY_PROVIDER=gaian + GAIAN_SANDBOX_* from the environment), customer app, edge
docker run -d --name qrpay-e2e-db -e POSTGRES_PASSWORD=pw -e POSTGRES_USER=anchor -e POSTGRES_DB=anchordb -p 5444:5432 postgres:15
( cd ../../../../anchor-template/business-server && DATABASE_URL=postgres://anchor:pw@localhost:5444/anchordb PORT=3000 ASSET_CODE=USDC \
  ASSET_ISSUER_PUBLIC=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 KYC_PROVIDER=mock ALLOW_MOCK_KYC=true \
  PLATFORM_JWT_ACCESS_SECRET=e2e-platform-jwt-secret-0123456789abcdef0123456789 NORDSTERN_API_URL=http://127.0.0.1:9000 SERVICE_SECRET=e2e-svc \
  QRPAY_ENABLED=true QRPAY_PROVIDER=gaian GAIAN_SANDBOX_API_KEY=… GAIAN_SANDBOX_SECRET_KEY=… AUTH_MODE=local LOCAL_JWT_SECRET=… OPERATOR_EMAIL=op@example.com npx tsx src/index.ts & )
( cd ../../../../anchor-template/anchor-client && NEXT_PUBLIC_E2E_WALLET=testnet npm run build && ASSET_CODE=USDC BIZ_URL=http://localhost:3000 npx next start -p 3001 & )
node edge.mjs &                      # :9000 single origin (stubs the identity-plane endpoints the app needs)
# 3. the run (needs puppeteer-core + @stellar/stellar-sdk; set SDK13_DIR to a dir that has it)
node e2e.mjs                         # 15 checks, ~4 minutes (it waits out a payment window on purpose)
```
It checks: wallet connect, sandbox identity, QR parse, quote with a live countdown, exact USDC / recipient / fees / network / "may not be recoverable" shown, one wallet signature,
settlement by polling (no webhooks), the exact USDC leaving the wallet, the transaction on the **testnet** ledger, and that an expiring quote disables approval with a "do not pay" message and never asks for another signature.
