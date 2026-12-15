#!/usr/bin/env bash
# NordStern local TESTNET demo. Brings up one real anchor: Anchor Platform 5.0.1 + business-server + Postgres (Docker),
# the aggregator (registry/quotes, host process) and a single-origin edge on :9000. Stellar TESTNET only.
# Requires: Docker, Node 20+, internet (Stellar testnet, friendbot, Soroban RPC). Nothing is pushed or deployed anywhere.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; D="$ROOT/demo/local"; W="$D/.demo"; mkdir -p "$W/cfg" "$W/logs"
export DEMO_DIR="$W"
# the testnet web_auth verifier contract for SEP-45 (from the Anchor Platform docs; testnet resets quarterly)
export SEP45_WEB_AUTH_CONTRACT_ID="${SEP45_WEB_AUTH_CONTRACT_ID:-CD3LA6RKF5D2FN2R2L57MWXLBRSEWWENE74YBEFZSSGNJRJGICFGQXMX}"
export ANCHOR_CONFIG_DIR="$W/cfg"
AGG_SECRET="local-demo-aggregator-secret-0123456789abcdef"
say() { printf '\n== %s\n' "$*"; }

say "1/7 dependencies"
for d in anchor-service anchor-service/control-plane anchor-template/aggregator-service packages/sdk; do
  [ -d "$ROOT/$d/node_modules" ] || (cd "$ROOT/$d" && npm ci --no-audit --no-fund --loglevel=error)
done

ln -sfn "$ROOT/anchor-service/node_modules" "$D/node_modules"   # lets flow.mjs resolve @stellar/stellar-sdk
say "2/7 testnet keys + the ANCH asset (friendbot; keys stay in demo/local/.demo/.env.testnet, git-ignored)"
if [ ! -f "$W/.env.testnet" ]; then (cd "$W" && node "$ROOT/anchor-service/scripts/setup-testnet.mjs"); else echo "reusing $W/.env.testnet"; fi
set -a; . "$W/.env.testnet"; set +a

say "3/7 anchor config rendered by NordStern's own provisioner code (config-gen.ts)"
(cd "$ROOT/anchor-service/control-plane" && npx tsx "$D/gen-config.mts" "$W/.env.testnet")

say "4/7 containers: Postgres, Anchor Platform 5.0.1, business-server"
docker compose -f "$D/compose.yml" up -d --build >"$W/logs/compose.log" 2>&1 || { tail -30 "$W/logs/compose.log"; exit 1; }
docker compose -f "$D/compose.yml" exec -T db psql -U anchor -d anchordb_demo -tc "SELECT 1 FROM pg_database WHERE datname='aggregatordb'" | grep -q 1 \
  || docker compose -f "$D/compose.yml" exec -T db psql -U anchor -d anchordb_demo -c "CREATE DATABASE aggregatordb" >/dev/null

say "5/7 aggregator (registry + quote comparison) on :3005"
export DATABASE_URL="postgres://anchor:anchor@127.0.0.1:5433/aggregatordb" PORT=3005 STELLAR_NETWORK=TESTNET ALLOW_PRIVATE_ANCHOR_HOSTS=true AGGREGATOR_SERVICE_SECRET="$AGG_SECRET"
(cd "$ROOT/anchor-template/aggregator-service" && npm run -s db:migrate >"$W/logs/aggregator-migrate.log" 2>&1)
if [ -f "$W/aggregator.pid" ] && kill -0 "$(cat "$W/aggregator.pid")" 2>/dev/null; then echo "aggregator already running"; else
  ( cd "$ROOT/anchor-template/aggregator-service" && nohup npx tsx src/index.ts >"$W/logs/aggregator.log" 2>&1 </dev/null & echo $! >"$W/aggregator.pid" ) >/dev/null 2>&1; fi

say "6/7 edge on :9000 (stands in for Traefik)"
if [ -f "$W/edge.pid" ] && kill -0 "$(cat "$W/edge.pid")" 2>/dev/null; then echo "edge already running"; else
  ( nohup node "$D/edge.mjs" >"$W/logs/edge.log" 2>&1 </dev/null & echo $! >"$W/edge.pid" ) >/dev/null 2>&1; fi

say "waiting for the anchor"
for i in $(seq 1 60); do
  curl -sf -m 3 http://localhost:9000/.well-known/stellar.toml | grep -q NETWORK_PASSPHRASE && curl -sf -m 3 http://localhost:3000/health >/dev/null && curl -sf -m 3 http://localhost:3005/v1/health >/dev/null && break
  sleep 4; [ "$i" = 60 ] && { echo "NOT UP: see $W/logs and 'docker compose -f demo/local/compose.yml logs'"; exit 1; }
done

say "7/7 register the anchor with the aggregator (same payload the platform sends)"
curl -sf -X POST http://localhost:3005/anchors -H 'content-type: application/json' -H "x-service-secret: $AGG_SECRET" -d "{
  \"id\":\"demo\",\"name\":\"NordStern Demo Anchor\",\"domain\":\"localhost:9000\",\"network\":\"testnet\",\"api_url\":\"http://localhost:3000\",
  \"status\":\"active\",\"regions\":[\"India\"],\"capabilities\":{\"supportedAssets\":[\"$ASSET_CODE\"],\"supportedRails\":[\"UPI\"],\"settlementModel\":\"instant\",\"assetIssuer\":\"$ASSET_ISSUER_PUBLIC\"},
  \"limits\":{\"min_amount\":1,\"max_amount\":100000},\"fee_config\":{\"fixed\":0,\"percent\":0}}" >/dev/null && echo registered

cat <<MSG

Anchor is UP (Stellar TESTNET, simulated fiat/KYC rails):
  stellar.toml   http://localhost:9000/.well-known/stellar.toml
  aggregator     http://localhost:3005/v1/anchors   (anchor id: demo)
  business API   http://localhost:3000   Platform API http://localhost:8085
Next: demo/local/check.sh   |   stop: demo/local/down.sh
MSG
