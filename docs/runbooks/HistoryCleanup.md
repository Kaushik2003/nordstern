# Git history cleanup plan (nothing has been pushed or force-pushed)

Goal (yours): the two personal files are **permanently removed from the repository history, including the July commits**. This document is the safe plan. Nothing below has been run against GitHub.

## 1. Facts (read-only checks, 2026-12-12)
| Item | Finding |
|---|---|
| Remote | `github.com/manovHacksaw/nordstern`, **public**, and it is a **fork of `Kaushik2003/nordstern`** (public, 2 forks; its `main` is at the same commit as the fork's `main`) |
| Branches on the fork | `main`, `feature/passkey-smart-wallets` (neither protected). No tags, no releases, no Actions runs, no Pages |
| Server-side refs | 6 `refs/pull/*` (merged PRs) that GitHub keeps and that **you cannot rewrite** |
| Collaborators | 1 on the fork (you); the upstream owner has a full copy of the history |
| `CCU-ND.pdf` | In **no** pushed commit. Only in my accidental local commit `0aefd4f`. Already absent from `release-candidate-clean` |
| `image.png_202607040131.jpeg` | In **2 pushed commits** (`2ee1a1a`, `764c04c`, July 6): in the fork, in upstream, and in any other fork |
| Also in the pushed history (not in your request) | `apps/landing/.zshrc ` (a shell rc with your local username and the community key already triaged as non-actionable), seeds of two disposable testnet accounts in an old harness file, and 34 `.next/cache` build-cache objects (~150 MB, no secrets) |

## 2. What a rewrite can and cannot do
Rewriting and force-pushing **your fork** removes the file from the fork's branches only. It does **not** remove it from: `Kaushik2003/nordstern` (and its other fork), the 6 pull-request refs, GitHub's cached object views reachable by commit SHA across the fork network, or anyone's clone. Full removal needs the upstream owner to rewrite too, every fork/clone to reset, and a GitHub Support "sensitive data" request for the PR refs and cached views. Alternatively: a **new repository** has none of that baggage.

## 3. Options (decision D1 in `OperationalChecklist.md`)
| | What | Removes the JPEG from | Cost |
|---|---|---|---|
| **A. New repository from cleaned history (recommended for the deadline)** | Rewrite locally (verified below), push the result as `main` of a brand-new public repo | the new repo, completely (no fork network, no PR refs, no old objects) | New URL; PR/issue history and the "fork of" link are not carried; tell the hackathon/readers the new URL; the old fork can then be deleted by you, and upstream's copy remains theirs to deal with |
| B. Coordinated in-place rewrite | Rewrite fork `main` + `feature/passkey-smart-wallets` (force-push), the upstream owner rewrites upstream, everyone re-clones, then a GitHub Support request | fork + upstream, eventually; PR refs only after Support acts | Needs the upstream owner's consent and action; every collaborator disrupted; slow; hashes change everywhere |
| C. Push the clean branch as-is | `release-candidate-clean` fast-forwards `main` (it descends from it) | nothing in July history; only keeps my accidental PDF commit out | Does **not** satisfy the request. Fastest |

## 4. The rewrite itself (verified in a dry run)
Dry run on a mirror of the real remote plus `release-candidate-clean` (kept at `~/Desktop/code/nordstern-purge-dryrun.git`; full pre-purge backup of every branch at `~/Desktop/code/nordstern-pre-purge-backup.bundle`, verified complete):
- Paths removed from every commit: `image.png_202607040131.jpeg`, `CCU-ND.pdf`.
- Result: both paths present in **0** commits of every branch; commit counts unchanged (`main` 232→232, `feature/passkey-smart-wallets` 159→159, `release-candidate-clean` 296→296); the tip tree of every branch is **byte-identical** to the original tip tree (the files were not in the tips).
- New tips: `main` `8e1014f`, `feature/passkey-smart-wallets` `4e7c65f`, `release-candidate-clean` `38fb0a3` (hashes change from the first affected commit onward).

Command used (a `git filter-repo` equivalent is preferred if you install it: `brew install git-filter-repo`):
```bash
git clone --mirror https://github.com/manovHacksaw/nordstern.git purge.git && cd purge.git
git fetch /path/to/local/repo release-candidate-clean:refs/heads/release-candidate-clean
git bundle create ../backup.bundle --branches                      # rollback point
# filter-repo:  git filter-repo --invert-paths --path image.png_202607040131.jpeg --path CCU-ND.pdf [--path 'apps/landing/.zshrc ']
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --index-filter \
  'git rm -q --cached --ignore-unmatch image.png_202607040131.jpeg CCU-ND.pdf' --tag-name-filter cat -- --branches
```
Optional extras to do in the **same** pass (your call, they only matter if you rewrite anyway): add `apps/landing/.zshrc ` to the removed paths; replace the two disposable seeds in old versions of `anchor-service/scripts/compat/compose.yml` with `filter-repo --replace-text`; drop the 34 `.next/cache` objects with `--path-glob '**/.next/cache/**' --invert-paths` (shrinks the repo by ~150 MB).

## 4b. Option A is prepared (decision D1, 2026-12-12)
- Rewrite with `git filter-repo` (installed in a throwaway venv, nothing system-wide) on a **fresh clone** of `release-candidate-clean`, producing a new local repository `~/Desktop/code/nordstern-clean` with **no remote configured** (filter-repo removes `origin`), so nothing can be pushed by accident.
- Removed from every commit: `image.png_202607040131.jpeg`, `CCU-ND.pdf`, `frontend/landing/.zshrc ` and `apps/landing/.zshrc ` (trailing space is part of the name), and the two disposable testnet seeds are replaced in old file versions by `REDACTED_TESTNET_SEED`.
- Authors, committers, timestamps and messages are preserved byte for byte (verified by comparing the full `name <email> date` sequence before and after); an `ATTRIBUTION.md` documents provenance. Licensing is unchanged: README says "TBD, all rights reserved" and no `LICENSE` file exists (see `UpstreamCleanupRequest.md` for the consent point).
- The upstream owner request is drafted in `UpstreamCleanupRequest.md` (not sent). Only `image.png…` and the `.zshrc` files are in shared history; the PDF and the seeds exist only in local unpushed commits, so they are fully removed by the new repository.
- Optional, not applied (not requested): the 34 `.next/cache` build-cache objects (~150 MB) from July history, absolute `/Users/<name>/` paths in old doc versions.

## 4c. Result of the Option A rewrite (local, nothing pushed) and the exact commands to publish it
Location: `~/Desktop/code/nordstern-clean` (branch `main`, **no remote configured**). Built from `release-candidate-clean` with `git filter-repo` plus one attribution commit.
- Verified: 302 rewritten commits (278 + 10 by the maintainer's two identities, 14 by the upstream owner; the attribution and documentation commits added afterwards are extra); author/committer names, e-mails and timestamps identical for every commit; messages identical except hash references inside messages (rewritten to the new hashes); the four paths are in **0** commits; no secret-pattern seed of ours remains (the only hits are upstream Anchor Platform test fixtures and SEP spec examples that are public); the tip tree equals the source tip except the removed `apps/landing/.zshrc `; gitleaks (the project's own CI version and config) over the whole history: 87 findings, every one a spec example, vendored Anchor Platform test fixture, skill-document sample, public contract id or test/dummy fixture (none is a real credential).
- Original repository, working branch and the verified backup bundle are untouched.

Publish (each step needs your explicit approval; none has been run):
```bash
# 1. YOU create the empty repository (no README/licence/gitignore), e.g. a private one first to check, then flip to public:
gh repo create <owner>/<name> --private --description "NordStern: anchor infrastructure as a service on Stellar"
# 2. ME, after your approval: add the remote and push main only (no force; the repository is empty)
cd ~/Desktop/code/nordstern-clean
git remote add origin git@github.com:<owner>/<name>.git
git push -u origin main
# 3. checks
gh api repos/<owner>/<name> --jq '{fork, parent: .parent.full_name, default_branch}'      # fork must be false
git ls-remote origin && git log --oneline -1
# 4. YOU: make it public only after the upstream owner's consent is recorded; update README/CONTRIBUTING clone URLs and the hackathon submission
```
Do **not** delete or rewrite the old fork until the new repository is verified and the submission points to it.

## 5. Execution plan (only after you approve; each step needs its own approval)
**Option A (recommended)**
1. You create the empty public repository (name, owner) and tell me the URL.
2. I re-run the rewrite from a fresh mirror including the extras you choose, verify (paths absent in all commits, tips identical), run the full CI-equivalent on the rewritten tip in a clean checkout.
3. You approve; I push the rewritten `release-candidate-clean` as `main` of the **new** repo only (no force needed, empty repo). Nothing touches the old repo.
4. You update the hackathon submission, README clone URL and any links; archive or delete the old fork when ready.
**Option B**
1. You get the upstream owner's agreement and schedule a freeze; announce to collaborators.
2. I rewrite as above; you approve; I `git push --force-with-lease` the rewritten `main` and `feature/passkey-smart-wallets` to the fork (and the owner does the same upstream). No tags exist to update.
3. Everyone: `git fetch --all && git reset --hard origin/<branch>` (or re-clone); local branches based on the old history must be rebased with `git rebase --onto`.
4. You file a GitHub Support sensitive-data removal request listing the commit SHAs, the 6 `refs/pull/*` refs, and the fork network.
**Rollback for either:** `git clone ~/Desktop/code/nordstern-pre-purge-backup.bundle` restores every pre-purge branch; the original local repository is untouched until you decide otherwise.

## 6. Collaborator checklist
- Known: upstream owner `Kaushik2003` (full copy of the old history), one other fork of upstream (unknown owner), the fork's PR refs.
- Anyone with a clone must not push old commits back (that would re-introduce the file); after a rewrite, re-clone.
- CI secrets/webhooks: none rely on commit hashes (no tags, no releases).
