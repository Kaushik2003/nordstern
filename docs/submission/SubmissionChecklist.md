# Submission checklist

Legend: [x] done and verified by us, [ ] needs you, [~] partially / see note. Source of the rules: the hackathon page (Stellar Passport), read 2026-12-12.

## Eligibility (from the page)
- [ ] Every team member has their **own Stellar Passport builder profile with GitHub connected** (automatic disqualification otherwise).
- [ ] The **repo is public** and **linked on Stellar Passport**: `https://github.com/manovHacksaw/nordstern` is public today (it will contain the cleaned history after the approved push).
- [ ] The team is registered (registration closed Dec 7).
- [~] Deadline: Dec 20 (page text); we target Dec 13.

## What the page says makes a strong submission, and where we stand
- [x] A working demo: `demo/local/up.sh` + `demo/local/check.sh` (reproducible), recorded video (yours).
- [x] A clear README that explains what it does, how to run it and which Stellar tools are used: `README.md` (top section), `demo/local/README.md`.
- [x] A real problem solved for real users: `Submission.md`.

## Tracks and bonus
- [x] **Open / Builder Tools**: SDK, anchor provisioning, aggregator.
- [x] **Stellar Payments with Fystack & Gaian**: Gaian integration (live against the Gaian sandbox with real testnet USDC).
- [~] **Ecosystem-tool bonus (two or more)**: Reflector (read-only oracle, price guard) and Smart Wallets (Smart Account Kit; the page links kalepail/passkey-kit, so whether Smart Account Kit counts is **unconfirmed**, ask the organizers).
- [ ] Whether one project may enter both tracks: **not stated** on the page.
- [ ] Whether an existing project is eligible: **not stated**; disclosed in `Submission.md`.
- [ ] Whether a live URL / video is required: **not stated**; we provide a video (yours) and a reproducible local stack. nordstern.live is the marketing website only.

## Repository readiness
- [x] No credentials, personal files or private keys in the final tree or history (scan in `FinalVerification.md`).
- [x] Attribution reconciled and verifiable (`ATTRIBUTION.md`); [ ] Kaushik's written consent text recorded (yours).
- [x] CI-equivalent suites green on a clean export of the final commit (`FinalVerification.md`).
- [x] Test-only wallet hook absent from default builds.
- [ ] Push approved and executed (yours); post-push verification commands ready.

## Form answers
Prepared in `Submission.md` (title, one-liner, short and long descriptions, problem, solution, technical implementation, ecosystem integration, differentiation, impact, what is new, roadmap, links).

## Demo video
- [ ] Recorded per `RecordingChecklist.md` and `DemoScript.md` (4 to 5 minutes). Fallback evidence for every segment is in `EVIDENCE.md`.
