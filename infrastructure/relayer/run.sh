#!/usr/bin/env bash
# Testnet gas sponsorship for passkey smart wallets: the OFFICIAL Smart Account Kit relayer proxy
# (stellar/smart-account-kit/relayer-proxy) in front of the hosted OpenZeppelin Channels relayer.
#   - fail-closed validation (wallet/deployer/WASM/auth-root/fee), CORS origin allowlist, per-IP + global rate limits
#   - API keys are minted per client IP by the proxy via the relayer's public /gen and kept in the worker's KV;
#     they never reach the browser and are not in this repo.
# Usage: ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3001 ./run.sh   (testnet only)
set -euo pipefail
PIN=378d53d                       # smart-account-kit commit this was verified against (2026-12-11)
DIR="${RELAYER_DIR:-/tmp/sak-relayer}"
PORT="${RELAYER_PORT:-8787}"
ORIGINS="${ALLOWED_ORIGINS:-http://localhost:5173,http://localhost:3001}"
if [ ! -d "$DIR/.git" ]; then git clone -q https://github.com/stellar/smart-account-kit "$DIR"; fi
git -C "$DIR" fetch -q --depth 1 origin "$PIN" 2>/dev/null || true
git -C "$DIR" checkout -q "$PIN" 2>/dev/null || echo "note: could not check out $PIN, using $(git -C "$DIR" rev-parse --short HEAD)"
cd "$DIR/relayer-proxy"
# workerd rejects the non-handler `SHARED_DEPLOYER` export used only by the proxy's own tests.
sed -i.orig 's/^export const SHARED_DEPLOYER/const SHARED_DEPLOYER/' src/index.ts
sed -i.orig2 "s#^ALLOWED_ORIGINS = .*#ALLOWED_ORIGINS = \"$ORIGINS\"#" wrangler.toml
[ -d node_modules ] || npm install --no-audit --no-fund --silent
exec npx wrangler dev --local --port "$PORT"
