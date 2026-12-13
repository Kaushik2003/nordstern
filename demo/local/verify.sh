#!/usr/bin/env bash
# CI-equivalent verification of the EXACT committed tree, in a clean export (no node_modules, no untracked files, no local config).
# usage: demo/local/verify.sh [git-ref]      Needs Docker (Testcontainers starts Postgres). Takes about 15-25 minutes. Nothing is pushed or deployed.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; REF="${1:-HEAD}"; SHA="$(git -C "$ROOT" rev-parse "$REF")"
OUT="${VERIFY_DIR:-$(mktemp -d)}"; mkdir -p "$OUT"; X="$OUT/export"; rm -rf "$X"; mkdir -p "$X"; LOG="$OUT/logs"; mkdir -p "$LOG"
git -C "$ROOT" archive "$SHA" | tar -x -C "$X"; echo "verifying commit $SHA exported to $X"
docker pull -q postgres:15 >/dev/null 2>&1 || true
RES="$OUT/results.tsv"; : >"$RES"
lf() { echo "$1" | tr -c 'A-Za-z0-9\n' '_'; }
run() { local name="$1" dir="$2"; shift 2; ( cd "$X/$dir" && "$@" ) >"$LOG/$(lf "$name").log" 2>&1; local rc=$?; printf '%s\t%s\n' "$name" "$([ $rc = 0 ] && echo PASS || echo "FAIL($rc)")" >>"$RES"; printf '%-52s %s\n' "$name" "$([ $rc = 0 ] && echo PASS || echo FAIL)"; return 0; }
inst() { local dir="$1" flags="${2:-}"; run "install: $dir" "$dir" npm ci --no-audit --no-fund --loglevel=error $flags; }
bt() { local dir="$1"; ( cd "$X/$dir" && node -e "const s=require('./package.json').scripts||{};process.exit(s.build?0:s.typecheck?1:2)" ); local k=$?; if [ $k = 0 ]; then run "build: $dir" "$dir" npm run build; elif [ $k = 1 ]; then run "typecheck: $dir" "$dir" npm run typecheck; fi; }
for w in platform/api anchor-service/control-plane anchor-template/aggregator-service packages/sdk anchor-template/business-server anchor-template/console apps/landing; do inst "$w"; bt "$w"; done
inst anchor-template/anchor-client --legacy-peer-deps; bt anchor-template/anchor-client
run "default build has no test-only wallet hook" anchor-template/anchor-client bash -c '! grep -rq "__NS_E2E_WALLET__" .next/static .next/server'
inst platform; run "typecheck: founder-console + admin-console (workspace)" platform bash -c 'npm run typecheck --workspace=founder-console --workspace=admin-console 2>/dev/null || (cd founder-console && npx tsc --noEmit && cd ../admin-console && npx tsc --noEmit)'
run "SDK example: build + typecheck" packages/sdk/examples/nextjs bash -c 'npm ci --no-audit --no-fund --loglevel=error && npm run build && npm run typecheck'
run "drift: SEP-45 copy matches the SDK" . node packages/sdk/scripts/sync-sep45.mjs --check
run "drift: QR-payment validators match the server" . node packages/sdk/scripts/sync-qrpay-validator.mjs --check
run "Gaian G0 tooling offline tests" anchor-template/business-server npm run test:gaian-tools
run "relayer gateway tests" infrastructure/relayer node --test gateway.test.mjs
for w in packages/sdk anchor-template/aggregator-service anchor-template/business-server platform/api anchor-service/control-plane; do run "tests: $w" "$w" npm test; done
echo; echo "== test counts"; for w in packages/sdk anchor-template/aggregator-service anchor-template/business-server platform/api; do printf '%-45s ' "$w"; grep -E "^ +Tests +" "$LOG/$(lf "tests: $w").log" | tail -1 | sed 's/^ *//'; done
printf '%-45s ' "relayer gateway"; grep -E "^(ℹ|#) (tests|pass|fail)" "$LOG/$(lf "relayer gateway tests").log" | tr '\n' ' '; echo
echo; echo "== summary ($SHA)"; cat "$RES"; echo "details: $LOG"; ! grep -q FAIL "$RES"
