#!/usr/bin/env bash
# Runs the essential B6 checks and the showcase scripts against the local demo anchor (demo/local/up.sh must be running). Stellar TESTNET only.
# Writes the full output of each step to demo/local/.demo/evidence/ and prints a summary. The Gaian "Pay abroad" run is separate (gaian/run.sh, needs sandbox keys).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; D="$ROOT/demo/local"; E="$D/.demo/evidence"; mkdir -p "$E"
curl -sf -m 5 http://localhost:9000/.well-known/stellar.toml >/dev/null || { echo "anchor not up: run demo/local/up.sh first"; exit 1; }
export NORDSTERN_AGGREGATOR_URL=http://localhost:3005 NORDSTERN_ANCHOR_ID=demo NORDSTERN_ALLOW_INSECURE_HTTP=1
PASS=0; FAIL=0
step() { local name="$1"; shift; local f; f="$(echo "$name" | tr -c 'A-Za-z0-9\n' '-' | cut -c1-60)"; printf '%-72s' "$name"; if ( "$@" ) >"$E/$f.log" 2>&1; then echo PASS; PASS=$((PASS+1)); else echo "FAIL  (see $E/$f.log)"; FAIL=$((FAIL+1)); fi; }
AGG="$ROOT/anchor-template/aggregator-service"; SDK="$ROOT/packages/sdk"; BIZ="$ROOT/anchor-template/business-server"
echo "B6: the SDK against a real Anchor Platform"
step "B6-1 anchor probe (SEP-1/10/24, CORS, domains)"       bash -c "cd '$AGG' && out=\$(npx tsx scripts/probe-anchor.ts http://localhost:9000 2>&1); echo \"\$out\"; ! echo \"\$out\" | grep -q '^FAIL'"
step "B6-2 registry doctor (dry run)"                        bash -c "cd '$AGG' && DATABASE_URL=postgres://anchor:anchor@127.0.0.1:5433/aggregatordb STELLAR_NETWORK=TESTNET ALLOW_PRIVATE_ANCHOR_HOSTS=true npx tsx scripts/registry-doctor.ts"
step "B6-3 SDK integration suites 01-03 (discovery, SEP-10, SEP-24)" bash -c "cd '$SDK' && npm run -s test:integration"
echo "Showcase"
step "SDK demo (discover, compare quotes, SEP-10, SEP-24 start)" bash -c "cd '$SDK' && npx tsx examples/local-demo.mts"
step "SDK: deposit to completion; withdrawal lock; SDK refuses to pay (F1)" bash -c "cd '$SDK' && npx tsx examples/local-deposit-withdrawal.mts | tee /dev/stderr | grep -q 'SUMMARY 6/6'"
step "SEP-24 deposit + withdrawal end to end (12 checks)"      bash -c "cd '$D' && node flow.mjs | tee /dev/stderr | grep -q 'SUMMARY 12/12'"
step "Reflector: live read + guard scenarios"                   bash -c "cd '$BIZ' && npx tsx '$D/reflector-demo.mts'"
step "Reflector: a locked withdrawal is unaffected by oracle outage/contradiction" bash -c "cd '$BIZ' && npx vitest run withdrawal-route -t 'after locking' --reporter=verbose"
step "Reflector: live oracle test (read-only)"                  bash -c "cd '$BIZ' && REFLECTOR_LIVE=1 npx vitest run reflector-reader.live"
if [ -x "$D/passkey/node_modules/.bin/esbuild" ] || (cd "$D/passkey" && npm ci --no-audit --no-fund --loglevel=error >/dev/null 2>&1); then
  step "Passkey smart wallet + SEP-45 login (headless passkey)" bash -c "cd '$D/passkey' && node run.mjs"
  step "SEP-45 deposit to the smart wallet (SAC transfer)"      bash -c "cd '$D' && node contract-deposit.mjs | tee /dev/stderr | grep -q 'SUMMARY 8/8'"
  if curl -s -m 2 -o /dev/null http://localhost:8787/; then
    step "Backup signer + lost-passkey recovery + transfer-out (gasless)" bash -c "cd '$D/passkey' && node recovery.mjs | tee /dev/stderr | grep -q 'SUMMARY 9/9'"
  else echo "recovery step skipped: start the gasless relayer first (demo.sh relayer start)"; fi
else echo "passkey step skipped: could not install demo/local/passkey dependencies"; fi
echo; echo "$PASS passed, $FAIL failed. Evidence: $E"; [ "$FAIL" = 0 ]
