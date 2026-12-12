#!/usr/bin/env bash
# "Pay abroad": browser -> customer app -> business-server -> REAL Gaian SANDBOX -> REAL Stellar TESTNET (throwaway payer, testnet USDC).
# Needs GAIAN_SANDBOX_API_KEY and GAIAN_SANDBOX_SECRET_KEY in the environment (or in the file named by GAIAN_ENV_FILE). They are only ever passed to the
# server process (business-server on :3100, so it can run beside the demo anchor on :3000), never to the browser, never printed. Takes ~6-8 minutes (the customer app is built once; the run waits out a payment window on purpose).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"; G="$ROOT/demo/local/gaian"; W="$ROOT/demo/local/.demo"; mkdir -p "$W/logs"
[ -n "${GAIAN_ENV_FILE:-}" ] && { set -a; . "$GAIAN_ENV_FILE"; set +a; }
: "${GAIAN_SANDBOX_API_KEY:?set GAIAN_SANDBOX_API_KEY}"; : "${GAIAN_SANDBOX_SECRET_KEY:?set GAIAN_SANDBOX_SECRET_KEY}"
PIDS=(); cleanup() { for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null || true; done; docker rm -f nordstern-demo-qrpay-db >/dev/null 2>&1 || true; }; trap cleanup EXIT
[ -d "$G/node_modules" ] || (cd "$G" && npm ci --no-audit --no-fund --loglevel=error)
echo "== payer: throwaway testnet wallet with testnet USDC"; (cd "$G" && node prepare-wallet.mjs | tail -3)
echo "== database"; docker rm -f nordstern-demo-qrpay-db >/dev/null 2>&1 || true
docker run -d --name nordstern-demo-qrpay-db -e POSTGRES_PASSWORD=pw -e POSTGRES_USER=anchor -e POSTGRES_DB=anchordb -p 127.0.0.1:5444:5432 postgres:15 >/dev/null
for i in $(seq 1 30); do docker exec nordstern-demo-qrpay-db pg_isready -U anchor -d anchordb >/dev/null 2>&1 && break; sleep 1; done
echo "== business-server (QR payments on, provider=gaian sandbox)"
( cd "$ROOT/anchor-template/business-server" && DATABASE_URL=postgres://anchor:pw@localhost:5444/anchordb PORT=3100 ASSET_CODE=USDC \
  ASSET_ISSUER_PUBLIC=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 KYC_PROVIDER=mock ALLOW_MOCK_KYC=true \
  PLATFORM_JWT_ACCESS_SECRET=e2e-platform-jwt-secret-0123456789abcdef0123456789 NORDSTERN_API_URL=http://127.0.0.1:9100 SERVICE_SECRET=e2e-svc \
  QRPAY_ENABLED=true QRPAY_PROVIDER=gaian AUTH_MODE=local LOCAL_JWT_SECRET=e2e-local-jwt-secret-0123456789abcdef0123456789 OPERATOR_EMAIL=op@example.com \
  GAIAN_SANDBOX_API_KEY="$GAIAN_SANDBOX_API_KEY" GAIAN_SANDBOX_SECRET_KEY="$GAIAN_SANDBOX_SECRET_KEY" \
  nohup npx tsx src/index.ts >"$W/logs/qrpay-biz.log" 2>&1 </dev/null & echo $! >"$W/qrpay-biz.pid" ) >/dev/null 2>&1; PIDS+=("$(cat "$W/qrpay-biz.pid")")
echo "== customer app (built once with the TEST-ONLY wallet hook; testnet builds only, mainnet builds refuse it)"
( cd "$ROOT/anchor-template/anchor-client" && [ -d node_modules ] || npm ci --legacy-peer-deps --no-audit --no-fund --loglevel=error )
( cd "$ROOT/anchor-template/anchor-client" && NEXT_PUBLIC_E2E_WALLET=testnet ASSET_CODE=USDC BIZ_URL=http://localhost:3100 npm run build >"$W/logs/qrpay-client-build.log" 2>&1 ) || { tail -20 "$W/logs/qrpay-client-build.log"; exit 1; }
( cd "$ROOT/anchor-template/anchor-client" && ASSET_CODE=USDC BIZ_URL=http://localhost:3100 nohup npx next start -p 3001 >"$W/logs/qrpay-client.log" 2>&1 </dev/null & echo $! >"$W/qrpay-client.pid" ) >/dev/null 2>&1; PIDS+=("$(cat "$W/qrpay-client.pid")")
( cd "$G" && E2E_STATE="${E2E_STATE:-$W/qrpay-e2e-state.json}" BIZ_PORT=3100 nohup node edge.mjs >"$W/logs/qrpay-edge.log" 2>&1 </dev/null & echo $! >"$W/qrpay-edge.pid" ) >/dev/null 2>&1; PIDS+=("$(cat "$W/qrpay-edge.pid")")
for i in $(seq 1 60); do curl -sf -m 3 http://localhost:3100/health >/dev/null && curl -sf -m 3 -o /dev/null http://localhost:9100/ && break; sleep 2; done
echo "== the run (15 checks)"; ( cd "$G" && node e2e.mjs )
