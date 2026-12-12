# Remaining decisions and actions that only a human can do

Nothing here has been done on your behalf. Items are ordered by how likely they are to block or sink the submission.

## Must do before submitting
| # | Item | Why it is yours | Detail |
|---|---|---|---|
| 1 | **Confirm the team is registered.** The page lists *Registration: Nov 30 – Dec 7* (closed) and the submission deadline as **Dec 20** in the text and **21 Dec 08:29** in the schedule widget (the page does not state a timezone; the widget appears to use the viewer's local time). Treat **Dec 20** as the deadline. | Needs your Stellar Passport login | If you registered, nothing to do. If not, ask the organizers immediately. |
| 2 | **Every member needs a Stellar Passport builder profile with GitHub connected** (automatic disqualification otherwise) and the **public repo linked on Passport**. | Needs each person's login | Repo to link: `https://github.com/manovHacksaw/nordstern` (public). |
| 3 | **Approve the exact push** (command and commit in `FinalVerification.md`). | Rewrites `main` of your fork | Not executed. |
| 4 | **Record Kaushik's written consent.** You said you have it. I have not seen it and cannot invent it. | Only you hold it | Paste the message (or a link/screenshot path) into `ATTRIBUTION.md` under "Contributor consent", or tell me the wording to record. |
| 5 | **Rotate the Gaian sandbox credentials** after the last demo recording (they were shared in chat and a screenshot) and never commit them. | Needs the Gaian portal | The repo contains none (scanned). |
| 6 | **Record the demo video** (`RecordingChecklist.md`, `DemoScript.md`). | Needs you on camera/screen | About 4 to 5 minutes. |
| 7 | **Submit the form** with `Submission.md`. | Needs your login | |

## Questions the public page does NOT answer (ask the organizers, or accept the risk)
The page was read in a real browser (both the text you pasted and the rendered tabs). The submission form itself is behind sign-in, so these are **not stated**:
- the exact submission form fields, whether a **video** is required (and its length), whether a **live deployed URL** is required (we have none: nordstern.live is the marketing site, so we show a reproducible local stack and a video);
- whether a project that **existed before the building period** (Dec 8 to 20) is eligible. Our repository history starts in June 2026; we disclose this plainly in `Submission.md` ("What is new") with the work done since Dec 8 listed separately;
- whether one project may enter **both** the Build Your Bridge track and the sponsored Gaian track;
- whether *Passkey Kit / Smart Wallets* includes **`stellar/smart-account-kit`** (the page links kalepail/passkey-kit). We describe what we use accurately as Smart Account Kit and do not claim Passkey Kit;
- judging criteria beyond "working demo, clear README, real problem".
Do not claim any of these as satisfied until confirmed.

## Decisions for you
| Item | Recommendation |
|---|---|
| Licence | You said none is needed. Note `packages/sdk/package.json` declares `"license": "Apache-2.0"` while the repository README says all rights reserved. Pick one (remove the field, or add a LICENSE with Kaushik's agreement). Not changed. |
| Publishing `@nordstern/sdk` | Not published. The package is `private: true`, version `0.0.0`. Exact commands are in `FinalVerification.md`. Judges can install from the packed tarball or the workspace instead. |
| Old history | The force-push replaces `main` on your fork. Old commits stay reachable through `refs/pull/1-6` and Kaushik's repository; the JPEG that was publicly accessible stays reachable until GitHub Support purges caches. Deferred as agreed. |
| The simulated-rails waiver | Not needed: the local demo labels mock rails and the production launch gate still refuses them. |

## Known gap to decide on
**F1 (Anchor Platform amount sync).** The SDK refuses to pay a withdrawal against Anchor Platform 5.0.1 because the business server does not write the locked terms (`amount_in`, receiving account) back to the Anchor Platform. You deferred this past the hackathon. If you want the SDK-driven withdrawal in the demo instead, it is a contained change (write `amount_in`/`amount_out`/deadline via `patchTransaction` at lock time, plus tests against the real image); it would break the feature freeze, so it is not done. See `docs/runbooks/B6-LiveIntegration.md`.

## Not demonstrated (blocked on credentials or out of scope), recorded honestly
| Item | Status |
|---|---|
| Founder and admin consoles end to end, anchor launch gate | **Blocked**: needs the full platform stack with real DIDIT KYC and Razorpay credentials and Resend email (the launch gate refuses mock rails by design). The provisioning step that does not need them (config generation) is run for real by the demo. |
| Operator console login | The console authenticates through platform-api. The demo uses a clearly labelled local identity stub to open the console against the real business server. |
| Verification against an **independently provisioned** real anchor (B6 as a release gate) | Not done. What we ran is B6 against **our own local Anchor Platform stack**; see `FinalVerification.md`. |
| Production items | Cashfree and Horizon live verification, Anchor Platform amount/expiry sync, Gaian production terms, smart-wallet contract audit, mainnet. See `docs/runbooks/ReleaseReadiness.md`. |
