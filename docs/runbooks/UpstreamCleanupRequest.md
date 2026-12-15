# Cleanup request for the upstream repository owner (DRAFT, not sent)

To: the owner of `github.com/Kaushik2003/nordstern` (and the maintainer of any other fork of it)
From: the maintainer of the fork `github.com/manovHacksaw/nordstern`
Status: **draft for your review. Nothing has been sent, pushed or rewritten.**

## Why you are receiving this
We are moving the NordStern hackathon submission to a **new repository** built from a cleaned copy of the history. Creating it does **not** remove anything from the repositories that already exist: your repository, the fork, the other fork and every clone still serve the files below by commit hash. Two personal files and one personal shell configuration file were committed by mistake in July. We ask you to remove them from your repository too.

## What needs to be removed (paths in every commit)
| Path | Commits that contain it (as of 2026-12-12) | Notes |
|---|---|---|
| `image.png_202607040131.jpeg` | `2ee1a1a`, `764c04c` (2026-07-06) | personal image |
| `frontend/landing/.zshrc ` (note the trailing space in the name) | `0165303`, `d72a367`, `8f85e6e` (2026-07-07) | shell configuration with a local username and a shared community API key |
| `apps/landing/.zshrc ` (same file after the 2026-07-11 move) | `382deee` | same |
`CCU-ND.pdf` was never pushed to any shared repository (it only existed in an unpushed local commit), so there is nothing to remove for it. The two old testnet seeds are likewise only in unpushed local commits.

## What a clean removal involves (on your side)
1. Take a backup: `git clone --mirror git@github.com:Kaushik2003/nordstern.git nordstern-backup.git && git -C nordstern-backup.git bundle create ../nordstern-before-cleanup.bundle --all`.
2. Install `git-filter-repo` (for example `pipx install git-filter-repo`), make a **fresh clone**, and run:
   ```bash
   git clone git@github.com:Kaushik2003/nordstern.git nordstern-clean && cd nordstern-clean
   git filter-repo --invert-paths \
     --path image.png_202607040131.jpeg \
     --path 'frontend/landing/.zshrc ' \
     --path 'apps/landing/.zshrc '
   ```
3. Verify: `git log --all --oneline -- image.png_202607040131.jpeg 'frontend/landing/.zshrc ' 'apps/landing/.zshrc '` prints nothing; commit count and authorship are unchanged (`git shortlog -sne --all`).
4. Force-push every branch: `git remote add origin git@github.com:Kaushik2003/nordstern.git && git push --force --all origin`. (Branch protection, if any, must be lifted for the push.) Pull-request refs (`refs/pull/*`) cannot be rewritten by you.
5. Tell every fork owner and collaborator to **re-clone** or `git fetch --all && git reset --hard origin/<branch>`; anyone who pushes an old branch back re-introduces the files.
6. Ask **GitHub Support** (https://support.github.com/contact, "Remove sensitive data") to purge cached views and the pull-request refs. Give them the repository, the paths and the commit hashes above, and ask them to run garbage collection across the fork network.

## Also needed from you
- **Consent and attribution for the new repository.** The history contains your commits (14, authored as "Kaushik Samadder"). The project README says the licence is **TBD, all rights reserved**; there is no `LICENSE` file in either repository. The new repository keeps every commit with its original author name, email and date, and adds an `ATTRIBUTION.md`. Please confirm in writing that you agree to your commits being published in the new repository, or tell us if you prefer to host it yourself.
- Whether you want the hackathon submission to stay under your repository instead.

## Suggested message
> Hi, we are preparing the hackathon submission and found three files committed by mistake in July (list above), now visible in the public history of your repository and our fork. We are publishing a cleaned copy as a new repository with all authorship preserved, and we need your OK to include your commits. The new repository does not remove the old copies: if you agree, please run the cleanup above and ask GitHub Support to purge the cached refs. Everything you need (commands, hashes, backup steps) is in `docs/runbooks/UpstreamCleanupRequest.md`. Thank you.

## Verification after you finish
`git ls-remote https://github.com/Kaushik2003/nordstern.git` (hashes changed from the first affected commit onward); `git log --all -- <paths>` empty in a fresh clone; a GitHub search for the file names returns nothing after Support completes the purge.
