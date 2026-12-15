# Recording checklist

Target length 4:30 to 5:00. Everything is Stellar **testnet**; say so in the first 20 seconds. Never show `.env`, a terminal with a secret, or a real wallet's seed. Use a throwaway testnet wallet.

## 0. One-time preparation (about 20 minutes, before you start recording)
```bash
cd ~/Desktop/code/nordstern-clean
demo/local/demo.sh doctor                 # all lines OK (warnings about busy ports are fine if the stack is up)
demo/local/demo.sh up --with-relayer      # anchor + aggregator + edge + gasless relayer (first run about 5 minutes)
demo/local/demo.sh check                  # expect: all steps PASS (a dry run that also warms caches)
demo/local/demo.sh recovery               # expect 9/9 (gasless passkey wallet, backup signer, lost-passkey recovery)
export GAIAN_SANDBOX_API_KEY=...  GAIAN_SANDBOX_SECRET_KEY=...    # your rotated sandbox keys, server side only
demo/local/demo.sh gaian --serve G<YOUR_TESTNET_ADDRESS>          # leaves "Pay abroad" + operator console up (leave it running in its own terminal)
```
Wallet: Freighter on **Testnet**, the address above funded with XLM and a trustline plus about 10 testnet USDC (issuer `GBBD47IF...`). Browser: Chrome. Terminal font 16+, dark theme, window split browser | terminal.
Fallbacks if anything fails live: the logs in `demo/local/.demo/evidence/` and the results table in `EVIDENCE.md`.

## 1. Scenes
| # | Time | Show (exact) | Do (exact) | Expect | If it fails |
|---|---|---|---|---|---|
| 1 | 0:00-0:30 | Title slide, then `docs/submission/Architecture.md` diagram 1 on GitHub | Talk track from `DemoScript.md` (problem) | Platform diagram | Static diagram only |
| 2 | 0:30-1:10 | Terminal: `cd packages/sdk && npx tsx examples/local-demo.mts` | Run it | Four numbered steps: discover, compare quotes (note the rate and guard fields), SEP-10 session, SEP-24 deposit start | `cat demo/local/.demo/evidence/SDK-demo*.log` |
| 3 | 1:10-1:40 | Terminal: `demo/local/demo.sh check` (let the first lines scroll) | Run, stop recording the wait, resume at the summary | `B6-1..3 PASS`, then the showcase lines PASS | The evidence logs |
| 4 | 1:40-2:25 | Terminal: `cd anchor-template/business-server && npx tsx ../../demo/local/reflector-demo.mts` | Run it | Live INR/USD and USDC/USD from Reflector with age; deviation table: OK, WARN, BLOCK-level but not blocked in advisory, blocked only in enforce; stale and unavailable = DEGRADED, never blocked | Evidence log |
| 5 | 2:25-3:20 | Terminal: `cd demo/local/passkey && node run.mjs` then `cd .. && node contract-deposit.mjs`; then open the printed stellar.expert link | Run both | `mode: GASLESS`, `PASS SEP-45 JWT ... sub == the wallet's contract address`, then `SUMMARY 8/8`; the contract page on stellar.expert | Evidence log |
| 6 | 3:20-3:45 | Terminal: `demo/local/demo.sh recovery` (cut to the result) | Run | `SUMMARY 9/9`: passkey added a backup key, transferred out, then the wallet was emptied with the backup key alone | Evidence log |
| 7 | 3:45-4:35 | Browser: `http://localhost:9100/__login`; connect Freighter (testnet) | Choose a non-Vietnamese nationality, fill the sandbox identity, paste the sample QR, read the review screen, approve in Freighter | Exact USDC to 7 decimals, countdown, "may not be recoverable" notice, status to Delivered | `demo/local/demo.sh gaian` headless run output (15 checks) |
| 8 | 4:35-4:55 | Browser: `http://localhost:9100/__operator` | Open QR payments | The payment appears in the operator console with its state and transaction hash | Screenshot in `EVIDENCE.md` |
| 9 | 4:55-5:00 | Slide: repo URL, "testnet only, mock fiat rails, nordstern.live is the marketing site" | Close | | |

## 2. After recording
- Rotate the Gaian sandbox keys.
- `demo/local/demo.sh down` (keeps keys) or `demo/local/demo.sh reset` (removes only this demo's containers, volumes and keys).
