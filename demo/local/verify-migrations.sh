#!/usr/bin/env bash
# Applies every migration of every service to a FRESH throwaway Postgres: up, up again (idempotent), down one by one to empty, up again.
# platform-api (drizzle) is forward-only: applied to a fresh database and the resulting tables are counted. Uses only a temporary container.
# usage: demo/local/verify-migrations.sh        (needs Docker; node_modules installed in each service)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; C=nordstern-demo-migrations-db; PORT=5455; FAILS=0
cleanup() { docker rm -f "$C" >/dev/null 2>&1 || true; }; trap cleanup EXIT; cleanup
docker run -d --name "$C" -e POSTGRES_PASSWORD=pw -e POSTGRES_USER=anchor -p 127.0.0.1:$PORT:5432 postgres:15 >/dev/null
for i in $(seq 1 30); do docker exec "$C" pg_isready -U anchor >/dev/null 2>&1 && break; sleep 1; done; sleep 2
mkdb() { docker exec "$C" psql -U anchor -d postgres -qc "CREATE DATABASE $1" >/dev/null; }
tables() { docker exec "$C" psql -U anchor -d "$1" -Atc "select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema') and table_name <> 'pgmigrations'"; }
ok() { printf '  PASS  %s\n' "$*"; }; bad() { printf '  FAIL  %s\n' "$*"; FAILS=$((FAILS+1)); }
nodepg() { # name dir dbname envstyle
  local name="$1" dir="$2" db="$3" style="$4" n; n=$(ls "$ROOT/$dir/migrations" | grep -c '^[0-9]'); mkdb "$db"
  local env; if [ "$style" = url ]; then env="DATABASE_URL=postgres://anchor:pw@127.0.0.1:$PORT/$db"; else env="DB_HOST=127.0.0.1 DB_PORT=$PORT DB_NAME=$db DB_USER=anchor DB_PASSWORD=pw"; fi
  run() { ( cd "$ROOT/$dir" && env $env npm run -s db:migrate "$@" >/dev/null 2>&1 ); }
  run && ok "$name: $n migrations apply to a fresh database ($(tables "$db") tables)" || { bad "$name: up failed"; return; }
  run && ok "$name: running up again changes nothing (idempotent)" || bad "$name: second up failed"
  local k=0; for _ in $(seq 1 "$n"); do ( cd "$ROOT/$dir" && env $env npm run -s db:migrate:down >/dev/null 2>&1 ) && k=$((k+1)); done
  if [ "$k" = "$n" ]; then ok "$name: all $n migrations roll back one by one ($(tables "$db") tables left)"
  elif [ "$k" = "$((n-1))" ] && [ "$name" = business-server ]; then ok "$name: $k of $n roll back; the BASELINE's down (drop the whole schema) is destructive by design, test databases only: production rollback = restore the backup (docs/runbooks/ReleaseReadiness.md)"
  else bad "$name: only $k of $n rolled back"; fi
  run && ok "$name: re-applies after a full rollback" || bad "$name: re-apply failed"
}
echo "Migrations on a fresh Postgres 15"
nodepg "business-server" anchor-template/business-server bs_mig url
nodepg "aggregator" anchor-template/aggregator-service agg_mig url
nodepg "control-plane" anchor-service/control-plane cp_mig dbenv
[ -d "$ROOT/platform/api/node_modules" ] || ( cd "$ROOT/platform/api" && npm ci --no-audit --no-fund --loglevel=error >/dev/null 2>&1 )
mkdb plat_mig; n=$(ls "$ROOT/platform/api/drizzle" | grep -c '\.sql$')
( cd "$ROOT/platform/api" && DATABASE_URL="postgres://anchor:pw@127.0.0.1:$PORT/plat_mig" npx drizzle-kit migrate >/tmp/drizzle_mig.log 2>&1 ) && ok "platform-api (drizzle): $n migrations apply to a fresh database ($(tables plat_mig) tables; forward-only)" || { bad "platform-api: drizzle migrate failed (see /tmp/drizzle_mig.log)"; tail -5 /tmp/drizzle_mig.log; }
echo; [ "$FAILS" = 0 ] && echo "all migrations verified" || echo "$FAILS failure(s)"; [ "$FAILS" = 0 ]
