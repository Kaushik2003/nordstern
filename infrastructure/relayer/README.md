# Relayer (gas sponsorship), testnet

Uses the official Smart Account Kit relayer proxy over the hosted OpenZeppelin Channels relayer (`https://channels.openzeppelin.com/testnet`, free API keys via `/gen`). `./run.sh` clones a pinned commit, applies one two-line local patch, and runs it with `wrangler dev` on `:8787`.

Verified 2026-12-11: gasless passkey-wallet creation through the proxy; non-allowlisted origin → 403; malformed submission → 400; 10 requests/minute/IP then 429.

**Security model.** Credentials stay server-side (per-IP API keys minted and stored by the proxy). The proxy validates every submission before spending: wallet / deployer / WASM-hash allowlists, auth-root shape, resource and total fee caps (`MAX_RESOURCE_FEE_STROOPS`, `MAX_TOTAL_FEE_STROOPS`), CORS origins, and per-IP + global rate limits (`RATE_LIMIT_PER_IP`, `RATE_LIMIT_GLOBAL`). It is an **unaudited reference service** (its own README says so): keep the sponsor balance small, testnet only for now. Mainnet is deferred.

To host it permanently, `wrangler deploy` on Cloudflare (needs a KV namespace for `API_KEYS`) or run `wrangler dev` behind our reverse proxy; either way set `ALLOWED_ORIGINS` to the real wallet origin(s).
