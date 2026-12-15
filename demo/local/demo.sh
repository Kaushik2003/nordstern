#!/usr/bin/env bash
# One entry point for the local TESTNET demo.   demo/local/demo.sh help
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; D="$ROOT/demo/local"; W="$D/.demo"
ok() { printf '  \033[32mOK\033[0m    %s\n' "$*"; }; warn() { printf '  \033[33mWARN\033[0m  %s\n' "$*"; WARNS=$((WARNS+1)); }; bad() { printf '  \033[31mFAIL\033[0m  %s\n' "$*"; FAILS=$((FAILS+1)); }
PORTS="5433:postgres 8080:anchor-platform 8085:anchor-platform-platform-api 3000:business-server 3005:aggregator 9000:edge 8787:relayer 5173:passkey-pages"

doctor() {
  FAILS=0; WARNS=0; echo "Dependencies"
  command -v docker >/dev/null && docker info >/dev/null 2>&1 && ok "docker daemon running" || bad "docker is not installed or not running (start Docker Desktop)"
  docker compose version >/dev/null 2>&1 && ok "docker compose v2" || bad "docker compose v2 missing"
  if command -v node >/dev/null; then v=$(node -p 'process.versions.node.split(".")[0]'); [ "$v" -ge 20 ] && ok "node $(node -v)" || bad "node $(node -v): need 20+"; else bad "node missing (need 20+)"; fi
  command -v npm >/dev/null && ok "npm $(npm -v)" || bad "npm missing"
  command -v curl >/dev/null && ok "curl" || bad "curl missing"
  CH="${CHROME_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"; [ -x "$CH" ] && ok "Chrome ($CH)" || warn "Chrome not found: needed only for the passkey/Gaian browser runs (set CHROME_PATH)"
  echo "Network (Stellar TESTNET + Reflector, read-only)"
  for u in https://horizon-testnet.stellar.org https://friendbot.stellar.org https://soroban-testnet.stellar.org https://soroban-rpc.mainnet.stellar.gateway.fm; do
    c=$(curl -s -m 8 -o /dev/null -w '%{http_code}' "$u" || true); [ "$c" != "000" ] && ok "$u (HTTP $c)" || bad "cannot reach $u"; done
  echo "Ports (should be free unless the demo is already up)"
  for p in $PORTS; do n=${p%%:*}; name=${p#*:}; if lsof -iTCP:"$n" -sTCP:LISTEN >/dev/null 2>&1; then
      if curl -s -m 2 -o /dev/null "http://localhost:$n/" 2>/dev/null || [ -d "$W" ]; then warn "port $n ($name) is in use (fine if the demo is already running)"; else bad "port $n ($name) is in use by another program"; fi
    else ok "port $n free ($name)"; fi; done
  echo "Optional"
  [ -n "${GAIAN_SANDBOX_API_KEY:-}" ] && [ -n "${GAIAN_SANDBOX_SECRET_KEY:-}" ] && ok "Gaian sandbox credentials present in the environment (not shown)" || warn "GAIAN_SANDBOX_API_KEY / GAIAN_SANDBOX_SECRET_KEY not set: the Gaian steps will be skipped"
  [ -f "$W/.env.testnet" ] && ok "testnet keys exist (demo/local/.demo/.env.testnet, git-ignored)" || warn "no testnet keys yet: 'up' creates them (friendbot)"
  echo; echo "$FAILS failure(s), $WARNS warning(s)"; [ "$FAILS" = 0 ]
}

health() {
  FAILS=0; WARNS=0
  chk() { c=$(curl -s -m 4 -o /dev/null -w '%{http_code}' "$2" || true); [ "$c" = "200" ] && ok "$1  $2" || bad "$1  $2 (HTTP $c)"; }
  chk "anchor stellar.toml  " http://localhost:9000/.well-known/stellar.toml
  chk "business-server      " http://localhost:3000/health
  chk "aggregator           " http://localhost:3005/v1/health
  c=$(curl -s -m 4 -o /dev/null -w '%{http_code}' http://localhost:8787/ || true); [ "$c" = 200 ] && ok "gasless relayer      http://localhost:8787" || warn "gasless relayer not running (optional): demo.sh relayer start"
  echo "containers:"; docker ps -a --filter name=nordstern-demo --format '  {{.Names}}  {{.Status}}' 2>/dev/null || true
  echo "registered anchors:"; curl -s -m 4 http://localhost:3005/v1/anchors | python3 -c "import sys,json; [print('  ',a['id'],a['homeDomain'],'available' if a['available'] else 'UNAVAILABLE',[x['code'] for x in a['assets']]) for a in json.load(sys.stdin)['anchors']]" 2>/dev/null || echo "   (aggregator not reachable)"
  [ "$FAILS" = 0 ]
}

relayer() {
  case "${1:-}" in
    start) mkdir -p "$W/logs"; if curl -s -m 2 -o /dev/null http://localhost:8787/; then echo "relayer already running"; else
        ( ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3001 RELAYER_DIR="${RELAYER_DIR:-$W/sak-relayer}" nohup "$ROOT/infrastructure/relayer/run.sh" >"$W/logs/relayer.log" 2>&1 </dev/null & echo $! >"$W/relayer.pid" ) >/dev/null 2>&1
        for i in $(seq 1 45); do curl -s -m 2 -o /dev/null http://localhost:8787/ && { echo "relayer up on :8787 (testnet gas sponsorship; first start clones and installs, ~1-2 min)"; return 0; }; sleep 3; done; echo "relayer did not start: see $W/logs/relayer.log"; return 1; fi ;;
    stop) [ -f "$W/relayer.pid" ] && kill "$(cat "$W/relayer.pid")" 2>/dev/null; pkill -f "wrangler dev --local --port 8787" 2>/dev/null; rm -f "$W/relayer.pid"; echo "relayer stopped" ;;
    *) echo "usage: demo.sh relayer start|stop" ;; esac
}

sdkapp() {
  local EX="$ROOT/packages/sdk/examples/nextjs"
  case "${1:-}" in
    start) mkdir -p "$W/logs"
      curl -s -m 3 -o /dev/null http://localhost:3205/ && { echo "SDK example app already running: http://localhost:3205"; return 0; }
      [ -d "$ROOT/packages/sdk/node_modules" ] || ( cd "$ROOT/packages/sdk" && npm ci --no-audit --no-fund --loglevel=error )
      ( cd "$ROOT/packages/sdk" && npm run -s build ) || { echo "SDK build failed"; return 1; }
      [ -d "$EX/node_modules" ] || ( cd "$EX" && npm ci --no-audit --no-fund --loglevel=error )
      ( cd "$EX" && NEXT_PUBLIC_NORDSTERN_AGGREGATOR_URL=http://localhost:3005 NEXT_PUBLIC_ALLOW_INSECURE_HTTP=1 NEXT_PUBLIC_ENABLE_DEV_WALLET=1 nohup npx next dev -p 3205 >"$W/logs/sdk-app.log" 2>&1 </dev/null & echo $! >"$W/sdk-app.pid" ) >/dev/null 2>&1
      for i in $(seq 1 40); do curl -s -m 3 -o /dev/null http://localhost:3205/ && { echo "SDK example app: http://localhost:3205 (testnet; throwaway in-browser dev wallet, or Freighter on testnet; needs demo.sh up)"; return 0; }; sleep 2; done; echo "did not start: see $W/logs/sdk-app.log"; return 1 ;;
    stop) for pid in $(lsof -tiTCP:3205 -sTCP:LISTEN 2>/dev/null); do ps -o command= -p "$pid" | grep -q "$ROOT" || lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | grep -q "^n$ROOT" && kill "$pid"; done; rm -f "$W/sdk-app.pid"; echo "SDK example app stopped" ;;
    *) echo "usage: demo.sh sdk-app start|stop" ;; esac
}

reset() {
  [ "${1:-}" = "--yes" ] || { echo "This removes ONLY this demo: its containers and volumes (project nordstern-demo), demo/local/.demo (testnet keys of the demo anchor, logs) and the demo's background processes."; printf "Type 'reset' to continue: "; read -r a; [ "$a" = reset ] || { echo aborted; return 1; }; }
  case "$W" in */demo/local/.demo) ;; *) echo "refusing: unexpected path $W"; return 1;; esac
  "$D/down.sh" --wipe; relayer stop >/dev/null 2>&1; docker rm -f nordstern-demo-qrpay-db >/dev/null 2>&1; echo "demo reset. Nothing outside demo/local/.demo and the nordstern-demo containers was touched."
}

case "${1:-help}" in
  doctor) doctor ;;
  up) shift; doctor || { echo "Fix the FAIL lines above, then retry."; exit 1; }; [ "${1:-}" = "--with-relayer" ] && relayer start; "$D/up.sh" ;;
  down) "$D/down.sh" ;;
  status) health ;;
  check) "$D/check.sh" ;;
  recovery) (cd "$D/passkey" && { [ -d node_modules ] || npm ci --no-audit --no-fund --loglevel=error; } && node recovery.mjs) ;;
  sdk-app) shift; sdkapp "$@" ;;
  rehearse) "$D/demo.sh" up --with-relayer && "$D/check.sh" && "$D/demo.sh" recovery ;;
  gaian) shift; "$D/gaian/run.sh" "$@" ;;
  relayer) shift; relayer "$@" ;;
  logs) shift; case "${1:-}" in anchor) docker logs --tail 80 nordstern-demo-anchor-platform-demo-1;; biz|business) docker logs --tail 80 nordstern-demo-business-server-demo-1;; aggregator|edge|relayer) tail -n 80 "$W/logs/$1.log";; *) echo "usage: demo.sh logs anchor|biz|aggregator|edge|relayer";; esac ;;
  reset) shift; reset "$@" ;;
  help|*) cat <<'MSG'
NordStern local TESTNET demo
  demo.sh doctor             check dependencies, network reachability, ports, optional credentials
  demo.sh up [--with-relayer]  start the anchor stack (keys + asset via friendbot, containers, aggregator, edge)
  demo.sh status             health of every piece
  demo.sh rehearse           up --with-relayer, then check, then recovery (a full dry run before recording)
  demo.sh check              B6 checks + SDK, Reflector, passkey/SEP-45 showcase (evidence logs)
  demo.sh recovery           passkey wallet: backup signer + lost-passkey recovery (gasless if the relayer is up)
  demo.sh gaian [--serve <G...>]   Gaian "Pay abroad" (needs sandbox keys in the environment; KEEP=1 keeps the stack up)
  demo.sh sdk-app start|stop the Next.js SDK example app (discover, compare, sign in, deposit, passkey) on :3205
  demo.sh relayer start|stop gasless passkey-wallet sponsorship (testnet)
  demo.sh logs <anchor|biz|aggregator|edge|relayer>
  demo.sh down               stop (keeps the testnet keys)
  demo.sh reset [--yes]      remove ONLY this demo's containers, volumes, keys and logs
Everything runs on Stellar testnet. Fiat deposit, KYC and INR payout are labelled mock adapters.
MSG
  ;;
esac
