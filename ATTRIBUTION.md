# Attribution and provenance

This repository's history is a **cleaned copy** of the history of `github.com/manovHacksaw/nordstern`, which is a fork of `github.com/Kaushik2003/nordstern`.
Every commit keeps its original **author, committer, e-mail, timestamp and message**; only commit hashes differ (hashes mentioned inside commit messages were
rewritten to match). Content was removed from the history because it was committed by mistake and is personal or must not be public: a personal image, a personal
shell configuration file, a personal PDF (never pushed), and two throwaway testnet account seeds. Nothing else was altered; the working tree equals the source branch
except for the removed shell configuration file.

## Authors in the rewritten history
The table counts the **302 commits rewritten from the source history** (everything up to and including the commit before `ddab5f3`, the commit that added this file). Commits made **after** the rewrite (documentation, the hackathon submission materials, the local demo) are all authored by the maintainer and are listed separately below, so the totals always reconcile: **total commits = 302 rewritten + commits since the rewrite**.
| Author identity | Commits (rewritten history) |
|---|---|
| manovHacksaw `<manovmandal@gmail.com>` (local commits) | 278 |
| Manobendra Mandal `<…@users.noreply.github.com>` (the same person, GitHub web commits) | 10 |
| Kaushik Samadder `<kaushiksamadder2003@gmail.com>` (`Kaushik2003`) | 14 |
| **Total rewritten** | **302** |

Verify at any time (these print the live numbers, so this document cannot go stale):
```bash
git rev-list --count ddab5f3^                      # 302  (the rewritten history)
git shortlog -sne ddab5f3^                         # 278 / 14 / 10 by identity
git rev-list --count ddab5f3^..HEAD                # commits added since the rewrite (all by the maintainer)
git rev-list --count HEAD                          # total = 302 + the line above
```

## License
Unchanged: the README states **TBD, all rights reserved by the project owners**, and neither the upstream repository nor this one contains a `LICENSE` file.
**Contributor consent.** Publishing the upstream owner's commits in this repository required the owner's consent. The maintainer (manovHacksaw) reported on 2026-12-12 that Kaushik Samadder (`Kaushik2003`) has given that consent; see `docs/submission/RemainingDecisions.md` for where the written confirmation is recorded.
Third-party code keeps its own licenses (for example the Stellar Anchor Platform sources and the Stellar Ecosystem Proposals referenced under `docs/`).
