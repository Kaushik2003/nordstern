#!/usr/bin/env bash
# "Pay abroad": browser -> customer app -> business-server -> REAL Gaian SANDBOX -> REAL Stellar TESTNET (throwaway payer, testnet USDC).
# Needs GAIAN_SANDBOX_API_KEY and GAIAN_SANDBOX_SECRET_KEY in the environment (or in the file named by GAIAN_ENV_FILE). They are only ever passed to the
# server process (business-server on :3100, so it can run beside the demo anchor on :3000), never to the browser, never printed. Takes ~6-8 minutes (the customer app is built once; the run waits out a payment window on purpose).
# usage: run.sh                       headless 15-check run (default)
#        KEEP=1 run.sh                          run the 15 checks, then keep the stack + operator console up so you can see the payment in the console
#        run.sh --serve <testnet G address>   leave the stack up for a HUMAN demo (real wallet such as Freighter on testnet): prints the URLs
set -euo pipefail
MODE=e2e; SERVE_ADDR=""; if [ "${1:-}" = "--serve" ]; then MODE=serve; SERVE_ADDR="${2:-}"; [[ "$SERVE_ADDR" =~ ^G[A-Z2-7]{55}$ ]] || { echo "usage: run.sh --serve <your TESTNET G... address>"; exit 2; }; fi
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"; G="$ROOT/demo/local/gaian"; W="$ROOT/demo/local/.demo"; mkdir -p "$W/logs"
[ -n "${GAIAN_ENV_FILE:-}" ] && { set -a; . "$GAIAN_ENV_FILE"; set +a; }
: "${GAIAN_SANDBOX_API_KEY:?set GAIAN_SANDBOX_API_KEY}"; : "${GAIAN_SANDBOX_SECRET_KEY:?set GAIAN_SANDBOX_SECRET_KEY}"
trap 'exit 130' INT TERM
PIDS=(); killport() { for pid in $(lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null); do if ps -o command= -p "$pid" 2>/dev/null | grep -q "$ROOT" || lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | grep -q "^n$ROOT"; then kill "$pid" 2>/dev/null || true; fi; done; }   # only processes started from THIS checkout
cleanup() { for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null || true; done; for port in 3100 3001 9100 3102; do killport "$port"; done; docker rm -f nordstern-demo-qrpay-db >/dev/null 2>&1 || true; }; trap cleanup EXIT
for port in 3100 3001 9100 3102 5444; do if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then echo "port $port is already in use (an earlier run still up? stop it with Ctrl-C, or free the port)"; exit 1; fi; done
[ -d "$G/node_modules" ] || (cd "$G" && npm ci --no-audit --no-fund --loglevel=error)
STATE="${E2E_STATE:-$W/qrpay-e2e-state.json}"
if [ "$MODE" = serve ]; then echo "== serve mode: your wallet $SERVE_ADDR (no key is ever given to this harness)"; printf '{"wallet":"%s"}' "$SERVE_ADDR" >"$STATE"
else echo "== payer: throwaway testnet wallet with testnet USDC"; (cd "$G" && E2E_STATE="$STATE" node prepare-wallet.mjs | tail -3); fi
echo "== database"; docker rm -f nordstern-demo-qrpay-db >/dev/null 2>&1 || true
docker run -d --name nordstern-demo-qrpay-db -e POSTGRES_PASSWORD=pw -e POSTGRES_USER=anchor -e POSTGRES_DB=anchordb -p 127.0.0.1:5444:5432 postgres:15 >/dev/null
for i in $(seq 1 30); do docker exec nordstern-demo-qrpay-db pg_isready -U anchor -d anchordb >/dev/null 2>&1 && break; sleep 1; done
echo "== business-server (QR payments on, provider=gaian sandbox)"
( cd "$ROOT/anchor-template/business-server" && DATABASE_URL=postgres://anchor:pw@localhost:5444/anchordb PORT=3100 ASSET_CODE=USDC \
  ASSET_ISSUER_PUBLIC=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 KYC_PROVIDER=mock ALLOW_MOCK_KYC=true \
  ANCHOR_SLUG=demo PLATFORM_JWT_ACCESS_SECRET=e2e-platform-jwt-secret-0123456789abcdef0123456789 NORDSTERN_API_URL=http://127.0.0.1:9100 SERVICE_SECRET=e2e-svc \
  QRPAY_ENABLED=true QRPAY_PROVIDER=gaian AUTH_MODE=local LOCAL_JWT_SECRET=e2e-local-jwt-secret-0123456789abcdef0123456789 OPERATOR_EMAIL=op@example.com \
  GAIAN_SANDBOX_API_KEY="$GAIAN_SANDBOX_API_KEY" GAIAN_SANDBOX_SECRET_KEY="$GAIAN_SANDBOX_SECRET_KEY" \
  nohup npx tsx src/index.ts >"$W/logs/qrpay-biz.log" 2>&1 </dev/null & echo $! >"$W/qrpay-biz.pid" ) >/dev/null 2>&1; PIDS+=("$(cat "$W/qrpay-biz.pid")")
HOOK=testnet; [ "$MODE" = serve ] && HOOK=""   # the test-only wallet hook is built ONLY for the headless run, never for a human demo
echo "== customer app (${HOOK:+with the TEST-ONLY wallet hook; }testnet only)"
( cd "$ROOT/anchor-template/anchor-client" && [ -d node_modules ] || npm ci --legacy-peer-deps --no-audit --no-fund --loglevel=error )
( cd "$ROOT/anchor-template/anchor-client" && NEXT_PUBLIC_E2E_WALLET="$HOOK" ASSET_CODE=USDC BIZ_URL=http://localhost:3100 npm run build >"$W/logs/qrpay-client-build.log" 2>&1 ) || { tail -20 "$W/logs/qrpay-client-build.log"; exit 1; }
( cd "$ROOT/anchor-template/anchor-client" && ASSET_CODE=USDC BIZ_URL=http://localhost:3100 nohup npx next start -p 3001 >"$W/logs/qrpay-client.log" 2>&1 </dev/null & echo $! >"$W/qrpay-client.pid" ) >/dev/null 2>&1; PIDS+=("$(cat "$W/qrpay-client.pid")")
( cd "$G" && E2E_STATE="$STATE" ANCHOR_SLUG=demo BIZ_PORT=3100 nohup node edge.mjs >"$W/logs/qrpay-edge.log" 2>&1 </dev/null & echo $! >"$W/qrpay-edge.pid" ) >/dev/null 2>&1; PIDS+=("$(cat "$W/qrpay-edge.pid")")
for i in $(seq 1 60); do curl -sf -m 3 http://localhost:3100/health >/dev/null && curl -sf -m 3 -o /dev/null http://localhost:9100/ && break; sleep 2; done
if [ "$MODE" != serve ]; then echo "== the run (15 checks)"; ( cd "$G" && E2E_STATE="$STATE" node e2e.mjs ); fi
if [ "$MODE" = serve ] || [ "${KEEP:-0}" = 1 ]; then
  echo "== operator console on :3102 (reads the same business-server; the demo identity stub grants the operator role)"
  ( cd "$ROOT/anchor-template/console" && [ -d node_modules ] || npm ci --no-audit --no-fund --loglevel=error )
  ( cd "$ROOT/anchor-template/console" && PLATFORM_API_URL=http://127.0.0.1:9100 BIZ_URL=http://localhost:3100 ANCHOR_SLUG=demo ASSET_CODE=USDC ANCHOR_NAME="NordStern Demo (testnet)" NETWORK_PASSPHRASE="Test SDF Network ; September 2015" \
      nohup npx next dev -p 3102 >"$W/logs/qrpay-console.log" 2>&1 </dev/null & echo $! >"$W/qrpay-console.pid" ) >/dev/null 2>&1; PIDS+=("$(cat "$W/qrpay-console.pid")")
  cat <<MSG

READY (Stellar TESTNET + Gaian SANDBOX).  Ctrl-C stops everything.
  Customer "Pay abroad":  http://localhost:9100/__login      (then connect Freighter on TESTNET with ${SERVE_ADDR:-the throwaway payer}; it needs testnet USDC)
  Operator console:       http://localhost:9100/__operator    (opens http://localhost:3102/qr-payments)
  Sample Vietnamese QR:   00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B
  Identity step: the sandbox needs a nationality that is NOT Vietnamese (e.g. choose another country).
MSG
  while :; do sleep 3600 & wait $!; done   # stay up until Ctrl-C or kill (the trap stops everything; `wait` lets the signal in)
fi
