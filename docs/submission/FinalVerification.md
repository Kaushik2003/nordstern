# Final verification

Commit verified: **3178a18b987b896c746b097db87092b3b05b8872** (the code commit; the commits after it change only documentation, which this document and `EVIDENCE.md` say; `git diff b3f8b98 HEAD --stat` shows it) (`git rev-parse HEAD` of `~/Desktop/code/nordstern-clean`, branch `main`). The 29-step `demo/local/verify.sh` was re-run on a **clean export of 3178a18** after the F2, F3, F4 and F5 fixes and exited 0: SDK 386, aggregator 140, business server 527 passed (6 skipped), platform API 50, control-plane 7, relayer gateway 8, Gaian tooling and every drift check green; every build and typecheck passes; the test-only wallet hook is absent from the default build. The live runs recorded below (check.sh 12/12, Gaian 15/15, recovery 9/9) were produced earlier from `62b3b47`, whose application source is unchanged except for the two control-plane fixes and the one-line business-server route alias, which the re-run covers. Everything below was produced from a **clean export of that exact commit** (`git archive`), with no `node_modules`, no untracked files and no local configuration, except the live testnet runs, which use the working tree at the same commit.

Reproduce: `demo/local/verify.sh` (CI-equivalent), `demo/local/verify-migrations.sh`, `python3 demo/local/scan-history.py`, `python3 demo/local/check-links.py`, `demo/local/demo.sh check`, `demo/local/demo.sh gaian`.

## 1. CI-equivalent run of the exported commit (`demo/local/verify.sh`)
28 of 28 steps pass (installs, builds and typechecks of 9 workspaces, the customer-app test-hook-absent check, platform consoles, SDK example app, two generated-code drift checks, Gaian tooling tests, relayer gateway tests, four test suites):

| Step group | Result |
|---|---|
| `npm ci` + build/typecheck: platform-api, control-plane, aggregator, SDK, business-server, operator console, landing, customer app, platform workspace (founder + admin consoles) | PASS |
| Test-only wallet hook absent from the default customer-app build (`__NS_E2E_WALLET__` not in `.next`) | PASS |
| SDK example app: build + typecheck | PASS |
| Drift: SEP-45 copy matches the SDK; QR-payment validators (SDK and customer app) match the server | PASS |
| Gaian G0 tooling offline tests; relayer gateway tests | PASS |
| Tests: SDK, aggregator, business-server, platform-api | PASS |

Exact test counts from that run:

| Suite | Result |
|---|---|
| `@nordstern/sdk` | **386** passed |
| business-server (real Postgres via Testcontainers) | **527** passed, 6 skipped (533) |
| aggregator | **140** passed |
| platform-api | **50** passed |
| relayer gateway (`node --test`) | **8** passed |
| Gaian G0 tooling (`node --test`) | **13** passed |
| **Total deterministic** | **1,124** passed, 0 failed, 6 skipped |

Notes on the 6 skipped business-server tests: 4 are opt-in live tests (`qrpay-live` against the Gaian sandbox, `reflector-reader.live` against the oracle; both were run live, see section 3) and 2 are documented skips (the local-auth OTP HTTP tests, because the local-auth router is not mounted; a pre-existing, documented gap).

## 2. Other deterministic checks
- **Migrations** (`demo/local/verify-migrations.sh`, fresh Postgres 15): business-server 11, aggregator 3, control-plane 1 apply, re-apply idempotently, roll back one by one and re-apply (business-server's *baseline* down drops the whole schema by design and is for test databases only; production rollback = restore the backup); platform-api (drizzle, forward-only) 8 migrations apply to a fresh database (20 tables).
- **Documentation links** (`demo/local/check-links.py`): 249 relative links in tracked Markdown/MDX files checked (third-party vendored docs excluded); none broken once this file exists.
- **Test-only wallet hook:** absent from the default build (above); the build refuses it for mainnet or invalid values.
- **Local-demo scripts:** `bash -n` on every shell script; `node --check` on every `.mjs`.

## 3. Live testnet runs (working tree at the same commit)
All on Stellar **testnet** (and the Gaian **sandbox**), with the local anchor stack running Anchor Platform 5.0.1. Details, transaction hashes and screenshots: `EVIDENCE.md`.

| Run | Result |
|---|---|
| `demo/local/check.sh` (probe 13/13, registry doctor, B6 suites 01-03 11 tests, SDK demo, SDK deposit/withdrawal lock + safe refusal (F1), SEP-24 flow 12/12, Reflector live read + guard + fault injection, locked-withdrawal test, live oracle test, passkey + SEP-45, SEP-45 deposit 8/8, backup-signer recovery 9/9) | **12 of 12 steps PASS** |
| Gaian "Pay abroad", headless browser to settlement against the sandbox | **15/15**, settled tx `e76cf0cc35720c24e2d0d2ec7b54a97f17a4960483bbb8ad4569f7d086012083` |
| `npm run test:integration:sim` (loopback simulator, *not* B6) | 13 passed, 1 skipped |

The live runs above were made at `62b3b47`. Since then: documentation, a `verify.sh` fix, and the two control-plane fixes F2 and F3 (with their tests and a one-line business-server route alias). F2 and F3 were also verified live by hand on an anchor provisioned by the platform stack (see `docs/runbooks/B6-LiveIntegration.md`).

## 4. Secrets, personal files and history
`python3 demo/local/scan-history.py` over **all** commits and the final tree: 0 unexplained matches. Benign matches are counted and explained by the script: Stellar SEP spec documents and Anchor Platform's own test fixtures (third-party), one deliberate fake seed in a negative test, one obvious `xxxx` placeholder in an example file. No `.pdf`, `.zshrc`, key, certificate or `.env` file is in the tree or any commit (Anchor Platform's own sample Kafka test keys under `anchor-platform/` in old history are third-party and excluded by path).

Also checked, **without printing them**: the secret values from the local `.env` files (the Gaian sandbox and production credentials among them) and the demo anchor's testnet secret keys were searched in **every commit and in the tree**: **0 hits**.

Attribution (`ATTRIBUTION.md`): the 302 rewritten commits are 278 + 10 + 14 by identity; the later commits are all by the maintainer; the table reconciles with `git rev-list --count HEAD`. Contributor consent: stated by the maintainer, text to be attached (`RemainingDecisions.md`).

## 5. Diff review
`clean` versus the approved `release-candidate-clean` (`diff -rq` of two exports): the product code is **byte-identical**. The only differences are (a) the removed personal files (`apps/landing/.zshrc `), (b) superseded scratch scripts under `anchor-service/scripts/compat/` replaced by `demo/local/`, (c) added documentation (`ATTRIBUTION.md`, `docs/submission/`, `demo/`), the README, link fixes in docs, and two SDK example scripts. No application source file changed after the approved release candidate.

## 6. SDK package (not published)
- `package.json`: `@nordstern/sdk`, version `0.0.0`, `private: true`, `exports` map with `import` and `require` conditions each carrying its own types, `main`/`module`/`types`, `files: [dist, README.md]`, `engines.node >=18`, `sideEffects: false`.
- `npm pack --dry-run`: **8 files**: `dist/index.js`, `dist/index.cjs`, their `.map` files, `dist/index.d.ts`, `dist/index.d.cts`, `README.md`, `package.json` (about 1.0 MB unpacked). No sources, tests, examples, environment files or internal docs.
- The packed tarball was installed into a clean project: **ESM import, CommonJS `require`, and TypeScript** (`nodenext` and `node10` resolution, `--strict`) all work.
- Install from the repository today (no publication needed): see `packages/sdk/README.md` ("Install").
- Open point: `package.json` declares `"license": "Apache-2.0"` while the repository declares no licence (`RemainingDecisions.md`).

**Exact publication commands (NOT executed; they need your decision on the licence and an npm account that owns the `@nordstern` scope):**
```bash
cd ~/Desktop/code/nordstern-clean/packages/sdk
npm ci && npm run build && npm test
npm pkg set private=false version=0.1.0                 # and decide the license field first
npm pack --dry-run                                      # re-check the 8 files
npm login                                               # an account that owns the @nordstern scope
npm publish --access public                             # use --dry-run first; add --provenance only from CI
git tag sdk-v0.1.0 && git push origin sdk-v0.1.0        # only after approval
```

## 7. Hackathon rules: what is confirmed and what is not
Source: the public page, read both as text you pasted and rendered in a real browser (the form is behind sign-in).
- Confirmed on the page: tracks, sponsored Fystack/Gaian track (must integrate at least one of the APIs), ecosystem tools list (Reflector, Trustless Work, Cavos, Passkey Kit / Smart Wallets, ZK on Soroban; two or more earns a bonus), teams of 1 to 5, each member needs a Stellar Passport profile with GitHub, repo must be public and linked on Passport, dates (building Dec 8 to 20, submission deadline Dec 20, judging Dec 21 to 29, results Dec 30), strong-submission criteria (working demo, clear README, real problem).
- **Not stated on the page, so not claimed:** form fields, video requirement and length, live-URL requirement, eligibility of a pre-existing project, simultaneous entry in two tracks, whether `stellar/smart-account-kit` counts as "Passkey Kit / Smart Wallets", judging weights. See `RemainingDecisions.md`.

## 8. The push (not executed; needs your approval)
Preconditions checked on 2026-12-12 (re-run them right before pushing):
```bash
git ls-remote https://github.com/manovHacksaw/nordstern.git refs/heads/main     # expect 479dd4c12722b365d29f7f6f4f0c615a6f8f8ddd (unchanged)
git bundle verify ~/Desktop/code/nordstern-pre-purge-backup.bundle                # "The bundle records a complete history."
```
The backup bundle verified; the remote `main` is still `479dd4c1...`, an ancestor of the original local branch; every other remote ref (`feature/passkey-smart-wallets`, `refs/pull/1-6`) is contained in the history that was rewritten.

**Exact command (HEAD below is filled in by the report; do not run it until you approve):**
```bash
cd ~/Desktop/code/nordstern-clean
git push --force-with-lease=main:479dd4c12722b365d29f7f6f4f0c615a6f8f8ddd \
  https://github.com/manovHacksaw/nordstern.git main:main
```
Post-push verification:
```bash
git ls-remote https://github.com/manovHacksaw/nordstern.git refs/heads/main        # must equal `git rev-parse HEAD`
T=$(mktemp -d) && git clone -q https://github.com/manovHacksaw/nordstern.git $T/n && cd $T/n
git rev-list --count HEAD && git shortlog -sne HEAD | head                         # commit count and authors as in ATTRIBUTION.md
python3 demo/local/scan-history.py . && python3 demo/local/check-links.py .         # both must exit 0
curl -s https://api.github.com/repos/manovHacksaw/nordstern | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['visibility'],d['default_branch'])"   # public main
```
Then link the repository on Stellar Passport (yours). Not covered by a push: the old commits stay reachable through `refs/pull/1-6` and Kaushik's repository until GitHub Support purges them.
