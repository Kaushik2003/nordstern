# Relayer (gas sponsorship), testnet

Uses the official Smart Account Kit relayer proxy over the hosted OpenZeppelin Channels relayer (`https://channels.openzeppelin.com/testnet`, free API keys via `/gen`). `./run.sh` clones a pinned commit, applies one two-line local patch, and runs it with `wrangler dev` on `:8787`.

Verified 2026-12-11: gasless passkey-wallet creation through the proxy; non-allowlisted origin → 403; malformed submission → 400; 10 requests/minute/IP then 429.

**Security model.** Credentials stay server-side (per-IP API keys minted and stored by the proxy). The proxy validates every submission before spending: wallet / deployer / WASM-hash allowlists, auth-root shape, resource and total fee caps (`MAX_RESOURCE_FEE_STROOPS`, `MAX_TOTAL_FEE_STROOPS`), CORS origins, and per-IP + global rate limits (`RATE_LIMIT_PER_IP`, `RATE_LIMIT_GLOBAL`). It is an **unaudited reference service** (its own README says so): keep the sponsor balance small, testnet only for now. Mainnet is deferred.

To host it permanently, `wrangler deploy` on Cloudflare (needs a KV namespace for `API_KEYS`) or run `wrangler dev` behind our reverse proxy; either way set `ALLOWED_ORIGINS` to the real wallet origin(s).

## Authentication and rate limits (read this)

The kit's proxy trusts the `CF-Connecting-IP` header for its **per-IP rate limit and per-IP API-key minting**. That is only safe when it really sits behind Cloudflare: anywhere else a client sends its own header and gets unlimited identities. Verified: 25 requests with 25 spoofed values were never limited (only the 100/min global cap would have bound). CORS is a browser convention and does not stop a script.

So never expose the proxy directly. `gateway.mjs` sits in front of it and:
- strips client-supplied `CF-Connecting-IP`/`X-Forwarded-For` and sets the IP from the real connection (or `TRUSTED_PROXY_HOPS` entries from the right of `X-Forwarded-For` when behind your own load balancer);
- requires a short-lived HMAC **ticket** (`/relay/<ticket>`) that the business-server issues only to an authenticated customer (`GET /customer/relayer-ticket`, 404 on mainnet or when unconfigured);
- limits per customer (per minute and per day), per IP and globally before forwarding; caps body size; allows only POST JSON.

```
RELAYER_TICKET_SECRET=<40+ random chars>   # same value in the gateway and the business-server
RELAYER_GATEWAY_URL=https://relay.<domain> # business-server → ticket URLs
GATEWAY_PORT=8788 ./gateway.mjs            # GATEWAY_MODE=open only for local demos (still IP/global limited)
node --test gateway.test.mjs               # 8 tests
```
The proxy itself must listen only on localhost / a private network reachable by the gateway.
