# Operational checklist: hackathon testnet release (dependency-ordered)

Legend: **[YOU]** only you can do it (decisions, accounts, credentials, GitHub, money). **[ME]** I do it, in this repository or on a machine you give me access to, **only after the approval named on the step**. **[BOTH]** needs you and me together.
`needs:` lists the steps that must be finished first. Nothing is pushed, force-pushed, deployed or published until you approve that operation. Everything stays **testnet-only**: Stellar testnet, Gaian sandbox, testnet USDC, smart wallets on testnet.
Background: `ReleaseReadiness.md` (review + runbook), `HistoryCleanup.md`, `B6-LiveIntegration.md`.

## Status of what is already done [ME]
| Done | Where |
|---|---|
| `release-candidate-clean` is the release branch (personal PDF removed from every commit; tree otherwise identical) | worktree `~/Desktop/code/nordstern-release` |
| 32 absolute local-path doc links → relative links (9 files) | commit `fdc595e` |
| Disposable testnet seeds removed from active code (the compat harness reads `.env.testnet`; the tree now has no secret seed) | `fdc595e` |
| Secure session cookies enforced: platform-api refuses to start with `ANCHOR_PUBLIC_SCHEME=https` or `NODE_ENV=production` unless `COOKIE_SECURE=true`; the standalone kit refuses the same; compose passes `COOKIE_SECURE`/`COOKIE_DOMAIN` through. Tests added | `fdc595e` |
| Provider-facing rate limits: per route and per customer on the QR-payment routes (in memory), plus a **shared Postgres allowance for every provider call** (customer routes and the background reconciler; reads 50/min, writes 30/min per credential, below the 5,000/h production-key budget), so instances that share a credential share the budget; 429 + `Retry-After`; a refused call is never sent. Tests added incl. 200 concurrent calls from 4 instances | `fdc595e` |
| History-cleanup plan, dry-run on a real-remote mirror, verified full backup bundle | `HistoryCleanup.md`, `~/Desktop/code/nordstern-purge-dryrun.git`, `~/Desktop/code/nordstern-pre-purge-backup.bundle` |

## Dec 14 gate (your instruction)
If DIDIT sandbox **or** Razorpay test credentials are not available by **Dec 14**, I implement the testnet-only simulated-rails waiver (`SimulatedRailsWaiver.md`: impossible on mainnet, labelled everywhere, tests proving the production launch requirements cannot be bypassed); otherwise it is never built. Cost estimate for approval before provisioning: `DemoCostEstimate.md` (about $80 to $96 for the 17-day window on a t3.xlarge; about $139 to $167 per month always on).

## Decisions taken (2026-12-12)
D1 = Option A (new repository, cleaned history; upstream cleanup request drafted, not sent) · D2 = dedicated testnet subdomain under nordstern.live on our own infrastructure, isolated from existing anchors (requirements to confirm: `DemoDeployment.md` section 1) · D3 = DIDIT + Razorpay sandbox (a clearly labelled simulated-rails mode was approved as a fallback but **does not exist in the code and needs an explicit go**; decision point Dec 14, see `DemoDeployment.md` 1a) · D4 = mock payout approved for testnet · D5 = deadline Dec 20, ready by Dec 18 (schedule in `DemoDeployment.md`).
Still needed from you: the answers to the five questions in `DemoDeployment.md` section 1, the new repository name/owner, and the upstream owner's consent (`UpstreamCleanupRequest.md`).

## Phase 0: decisions [YOU] (kept for reference; resolved above)
| ID | Decision | needs |
|---|---|---|
| D1 | **History:** (A) new repository from cleaned history [recommended], (B) coordinated rewrite of the fork + upstream `Kaushik2003/nordstern`, or (C) push the clean branch as is (does not remove the July JPEG). Also: purge `apps/landing/.zshrc `, the old seeds and the `.next/cache` objects in the same pass? | none |
| D2 | **Where the demo runs:** one VM with Docker + a domain with TLS (required: cookies are `Secure`). Name the host, domain suffix and who owns DNS | none |
| D3 | **Rails for the fresh anchor:** the platform refuses to launch an anchor without real DIDIT KYC + Razorpay (test mode on testnet). Provide a dedicated sandbox DIDIT application (api key, workflow id, webhook secret) and Razorpay **test** keys, or give the go for the testnet-only simulated-rails change (not built yet) by Dec 14 | none |
| D4 | Payout rail for the demo: mock (recommended; Cashfree verification is deferred) | none |
| D5 | Hackathon deadline and judging constraints that affect the order (your notes say deadline Dec 20) | none |

## Phase 1: credentials and accounts [YOU]
| ID | Task | needs |
|---|---|---|
| C1 | **Rotate the exposed Gaian credentials** (the sandbox pair shown in screenshots) and revoke the unused production pair; update only the server environment/secret store, never the repo | none |
| C2 | Replace the throwaway testnet wallet secrets that live on this machine (`.env`, the git-ignored state file) | none |
| C3 | Put the new values in the deployment environment (D2) and give me a way to read variable **names** (not values) to verify they are set | C1, D2 |
| C4 | Have the hackathon accounts ready (Stellar Passport + GitHub for every member, public repo) per the hackathon rules in your notes | none |

## Phase 2: repository, last code checks [ME]
| ID | Task | needs |
|---|---|---|
| R1 | Re-run the full CI-equivalent from a clean export of `release-candidate-clean` after the hardening commits; fix any reproducible failure | none |
| R2 | Tag the release candidate locally; produce the image list and build the images (`docker build`) without pushing them | R1 |
| R3 | **Re-run the history rewrite** from a fresh mirror with the extras chosen in D1, verify (paths absent in every commit, tips identical, tests on the rewritten tip) | D1, R1 |

## Phase 3: history and publishing [BOTH]
| ID | Task | needs |
|---|---|---|
| H1 | **[YOU]** Create the empty public repository (option A) or coordinate with the upstream owner (option B) | D1 |
| H2 | **[YOU approve] [ME push]** Option A: push the rewritten `release-candidate-clean` as `main` of the new repository (no force). Option B: `--force-with-lease` push of the rewritten branches to the fork. Option C: push the branch (fast-forward) | R3, H1, explicit approval of this push |
| H3 | **[YOU]** GitHub Support sensitive-data request (option B only) listing commit SHAs and the `refs/pull/*` refs; update README clone URL and the hackathon submission | H2 |
| H4 | **[YOU]** Tell collaborators (upstream owner, the other fork) to re-clone / reset (option B) | H2 |

## Phase 4: environment prerequisites [YOU, with my review]
| ID | Task | needs |
|---|---|---|
| E1 | Provision the VM, Docker, ports, DNS and a TLS front door (Traefik or your proxy) for `register.<suffix>`, `admin.<suffix>`, `*.anchors.<suffix>` | D2 |
| E2 | Provide a **funded testnet account** (friendbot) public key for `WALLET_PROOF_SIM_ACCOUNT` and a payer wallet holding testnet USDC (I can create and fund throwaway ones for tests on your instruction) | none |
| E3 | Network egress: Horizon testnet, Soroban testnet RPC, hosted relayer (OpenZeppelin Channels testnet), Gaian sandbox (`sandbox.gaian.network`), DIDIT, Razorpay | E1 |
| E4 | **[ME]** Verify the testnet contract set is live: `node infrastructure/testnet-contracts/check.mjs`; redeploy with `ensure.mjs` if a testnet reset happened | E3 |

## Phase 5: deployment (fresh testnet anchor, existing anchors untouched) [ME after your deploy approval]
Order and verification are in `ReleaseReadiness.md` section 4; condensed:
| ID | Task | needs |
|---|---|---|
| P1 | **Backups** of every database that exists on the target (`pg_dump -Fc`), the config directory and `.env.base`; record image digests. (A clean VM has nothing to back up; still record it.) | E1, deploy approval |
| P2 | Platform stack from `infrastructure/docker/platform.yml` with `COOKIE_SECURE=true`, `ANCHOR_PUBLIC_SCHEME=https`, `COOKIE_DOMAIN`, `WALLET_PROOF_SIM_ACCOUNT`, `AGGREGATOR_SERVICE_SECRET`, strong JWT/service/admin secrets. Verify: platform-api starts (it refuses otherwise), migrations applied | P1, C3, E2 |
| P3 | Relayer proxy (private) + gateway in ticket mode; `RELAYER_TICKET_SECRET` shared with the business-server | P2 |
| P4 | **Provision a fresh testnet anchor** (founder application → admin approval → redeem → control-plane provisioning) with Anchor Platform 5.0.1, SEP-45 contract id, DIDIT + Razorpay test rails (D3), `QRPAY_ENABLED=true`, `QRPAY_PROVIDER=gaian`, the new Gaian sandbox pair, `QRPAY_RL_*` left at defaults unless you ask | P2, P3, C1, D3, D4, E4 |
| P5 | Verify the fresh anchor: stellar.toml, SEP-10 and SEP-45 login, `GET /health`, business-server log shows migrations `1720200000000`…`1720800000000` and `qrpay worker started`, `GET /admin/qrpay/health` shows `testnet`, anonymous calls to `/customer/pay/*` and `/admin/qrpay/*` return 401, session cookies carry `Secure` | P4 |
| P6 | Security configuration proof: cookie flags (`Secure`, `HttpOnly`, `SameSite`), a burst of `parse`/`refresh` requests returns 429 with `Retry-After`, the provider call count does not grow past the limits | P5 |

## Phase 6: verification [ME, with you where a human is needed]
| ID | Task | needs |
|---|---|---|
| V1 | **Core B6 against the fresh anchor** (`B6-LiveIntegration.md` Part A steps 1-5, 7, 9): anchor probe, registry doctor, integration suites 01-03, interactive withdrawal and deposit end to end, crash-recovery drill, SEP-45 passkey login. Evidence kept. Step 6 (gated automated payment) only if you want it | P5 |
| V2 | **[BOTH]** Interactive steps that need a human (KYC form, Razorpay test checkout): I drive them in a browser where possible; you do the ones that need your identity or device | V1 |
| V3 | Manual passkey buy, then confirm the deposit shows under Activity (the tracking fix) | P5 |
| V4 | Pay abroad: sandbox identity, scan the documented Vietnam QR from a non-Vietnamese-national payer, approve, reach *completed*; check the console QR page and that the review queue is empty. Optionally the 15-check automated run | P5, E2 |
| V5 | INR smoke: `anchor-service/scripts/test-deposit.mjs`, `test-withdrawal.mjs` | P5 |
| V6 | **Go / no-go** against the criteria below | V1-V5 |

**Go criteria:** all of P5/P6 and V1-V5 pass with evidence; review queue 0; stuck 0; no `reconcile step failed` bursts; cookies Secure; no credential in repo, image or logs; `NEXT_PUBLIC_E2E_WALLET` unset (CI guard green).
**Stop conditions:** any mainnet reference, any request to the Gaian production host, any secret in a log or response, a failed money-safety test (double payment, unverified verify), or a CI failure that is not understood.

## Phase 7: operation during the demo
| ID | Task | Owner |
|---|---|---|
| O1 | Watch the console QR page (review/stuck), AP and business-server logs; kill switches ready: `QRPAY_ENABLED=false`, unset `WALLET_PROOF_SIM_ACCOUNT`, rotate `RELAYER_TICKET_SECRET` | ME while connected; YOU have the same switches |
| O2 | Rollback (`ReleaseReadiness.md` 4.3): previous image digests, schema left as is (additive). Data restore only for suspected corruption | BOTH |
| O3 | Testnet reset contingency: re-run `ensure.mjs` and re-provision the web-auth contract; the asset must be re-issued on the fresh anchor | ME |

## Deferred until after the hackathon (explicitly out of scope now)
Cashfree production verification, Anchor Platform `amount_out`/expiry synchronisation (`B6-LiveIntegration.md` parts B and C), any real-money or mainnet path, Gaian production terms and KYC partner approval, smart-wallet audit, shared wallet origin, four-eyes approval, purging history beyond what D1 selects.

## What blocks what (critical path)
`D1, D2, D3, C1` → (`E1`, `E2`, `E4`) → `P1` → `P2` → `P3` → `P4` → `P5` → `P6` → `V1…V5` → `V6`. History work (`R3` → `H1` → `H2`) runs in parallel and must finish before the repository is shown publicly. Nothing in Phase 5 starts without your deploy approval; nothing in Phase 3 pushes without your push approval.
