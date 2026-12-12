#!/usr/bin/env bash
# Stops the local demo (containers, aggregator, edge). Keeps keys and data unless --wipe.
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; D="$ROOT/demo/local"; W="$D/.demo"
for p in aggregator edge; do [ -f "$W/$p.pid" ] && kill "$(cat "$W/$p.pid")" 2>/dev/null; rm -f "$W/$p.pid"; done
if [ "${1:-}" = "--wipe" ]; then DEMO_DIR="$W" docker compose -f "$D/compose.yml" down -v 2>/dev/null; rm -rf "$W"; echo "wiped containers, volumes and keys"; else DEMO_DIR="$W" docker compose -f "$D/compose.yml" down 2>/dev/null; echo "stopped (keys kept)"; fi
