#!/bin/bash
# usage: up.sh <ap-image>
cd /tmp/p0; docker compose --env-file .env.testnet -f compose.yml down -v >/dev/null 2>&1
AP_IMAGE=$1 docker compose --env-file .env.testnet -f compose.yml up -d >/dev/null 2>&1
for i in $(seq 1 40); do sleep 4; curl -s -m 3 localhost:8080/.well-known/stellar.toml | grep -q NETWORK && curl -s -m 3 localhost:3000/health >/dev/null 2>&1 && { echo "UP after $((i*4))s"; exit 0; }; done
echo "NOT UP"; docker compose -f compose.yml ps; docker compose -f compose.yml logs --tail 15 anchor-platform-p0 | cut -c1-200
