# UI screens runbook: where every screen lives, how to open it, how to change it

For anyone redesigning NordStern screens (and the demo app). Every path is relative to the repository root. Everything runs on **Stellar testnet**; nothing here moves real money. Facts below were read from the code and confirmed by clicking through a platform-provisioned anchor on 2026-12-13. Anything I could not confirm is marked **(unverified)**.

**The rule for design work:** change how screens look and read, not what they do. The product is frozen for the hackathon (see `docs/submission/RemainingDecisions.md`). Wording that protects money or states the truth must stay true (see section 7).

---

## 1. The apps at a glance

| # | App | Who uses it | Code root | Dev port | What it is |
|---|---|---|---|---|---|
| 1 | **Customer app** | An anchor's end customer | `anchor-template/anchor-client` | 3001 | Sign in, verify identity, buy / sell, pay abroad, history, profile |
| 2 | **Hosted anchor pages** (SEP-24 interactive) | A customer opened from a wallet or the SDK | `anchor-template/business-server/src/sep24.ts` | 3000 (server) | Server-rendered HTML: KYC, amount, trustline, payment, status. **Not React** |
| 3 | **Operator console** | The anchor's owner / staff | `anchor-template/console` | 3001 | Transactions, treasury, pricing, audit, reviews, API keys |
| 4 | **Founder console** | A business applying to become an anchor | `platform/founder-console` | 3000 (4001 in the stack) | Apply, redeem the invite, watch provisioning, portfolio |
| 5 | **Admin console** | NordStern's internal team | `platform/admin-console` | 3000 (4002 in the stack) | Review applications, fleet of anchors, provisioning |
| 6 | **SDK example app** (the "demo app") | A developer trying `@nordstern/sdk` | `packages/sdk/examples/nextjs` | 3100 | Discover anchors, compare quotes, sign in, deposit / withdraw, passkey |
| 7 | **Marketing site** | The public | `apps/landing` | 3000 | nordstern.live. **Synthetic data**, no backend |
| 8 | **Docs site** | Developers | `apps/docs` | 3000 | Documentation (content in `apps/docs/content/docs`) |
| 9 | **Mobile app** | **(unverified)** | `apps/mobile` | Expo | Expo app; **not part of the hackathon demo** and I did not run it |

Apps 1, 3, 4, 5, 6, 7 and 8 are Next.js (App Router) with Tailwind CSS 4. Layouts live in `app/**/layout.tsx`, the screen for each address is the `page.tsx` in the matching folder, and a folder name in parentheses such as `(app)` only groups files; it is not part of the address.

---

## 2. Look and feel: where the styling comes from

The visual system is described in [`docs/design/DESIGN.md`](../design/DESIGN.md): the drawings, colours, motion, and what to leave out. Picture sources are in [`docs/design/ART.md`](../design/ART.md); a comparison with established products is in [`docs/design/BENCHMARK.md`](../design/BENCHMARK.md).

- **Fonts:** Archivo for headings, Clear Sans for text, Archivo Extended for amounts.
- **Colours:** paper `#f2f2f0`, surface `#ebebe8`, lines `#cfcfca` / `#8f8f89`, secondary text `#44443f`, ink and buttons `#000000`, violet `#5b419c` / `#42217a`. Each app keeps them in its `app/globals.css` (Tailwind 4 `@theme`); the home page keeps its own in `apps/landing/live/`, and the other marketing pages in `apps/landing/app/pages.css`.
- **Shared drawing code:** `packages/design-system/mark/` (an initial on a block, shown until an anchor uploads a logo) and `packages/design-system/iso/` (bank, network, phone and coins, drawn with the landing map's own code; also the sign-in pictures). Edit there, then run `node packages/design-system/sync.mjs`; `--check` reports any copy that has drifted.
- **What an anchor can change:** its name, logo and display name, from environment variables read in `lib/brand.ts` (`ANCHOR_NAME`, `ANCHOR_DISPLAY_NAME`, `ANCHOR_LOGO_URL`, `ASSET_CODE`).
- **Shared UI primitives**, per app (there is no shared package yet; the apps each carry their own copy):
  - Operator console: `components/ui/` (`badge`, `button`, `card`, `input`, `label`, `skeleton`, `stat`, `table`).
  - Customer app: `components/ui.tsx`, `motion.tsx`, `avatar.tsx`, `brand-mark.tsx`, `ecosystem.tsx`.
  - Admin console: `components/primitives.tsx`, `scaffold.tsx`, `shell.tsx`.
  - Founder console: `components/ui/`, `components/onboarding/`, `components/sidebar.tsx`.
- **Navigation lists to edit:** customer app `app/(app)/layout.tsx` (the `NAV` array near the top), operator console `components/nav.tsx` (`GROUPS`), admin console `lib/nav.ts`.

---

## 3. How to see the screens

### A. No backend needed (landing and docs)
```bash
cd apps/landing && npm install && npm run dev     # marketing site
cd apps/docs    && npm install && npm run dev     # docs site
```

### B. Run one app with hot reload against a running stack
Each app needs the backend it talks to. Environment variables each app reads:

| App | Variables | Notes |
|---|---|---|
| Customer app | `BIZ_URL`, `PLATFORM_API_URL`, `NEXT_PUBLIC_ASSET_CODE`, `NETWORK_PASSPHRASE` | `npm run dev` (port 3001) |
| Operator console | `BIZ_URL`, `PLATFORM_API_URL`, `ANCHOR_SLUG`, `ASSET_CODE`, `ANCHOR_NAME`, `NETWORK_PASSPHRASE` | `npm run dev` (port 3001) |
| Founder console | `API_URL` (platform-api) | `API_URL=http://localhost:4000 npm run dev` |
| Admin console | `API_URL`, `NEXT_PUBLIC_FOUNDER_URL` | `API_URL=http://localhost:4000 npm run dev -- -p 3001` |
| SDK example app | `NEXT_PUBLIC_NORDSTERN_AGGREGATOR_URL`, `NEXT_PUBLIC_ALLOW_INSECURE_HTTP=1`, `NEXT_PUBLIC_ENABLE_DEV_WALLET=1` | `npx next dev -p 3100` (testnet only) |

Each app's own `README.md` lists its required environment.

### C. The whole stack (every screen with real data)
1. Docker Desktop and Node 20+.
2. **Platform** (founder console, admin console, provisioner, aggregator):
   ```bash
   cd anchor-service && node scripts/setup-base.mjs        # writes .env.base (git-ignored)
   # add your OWN keys to anchor-service/.env.base (never commit): DIDIT_API_KEY, DIDIT_WORKFLOW_ID,
   # and for the external-USDC asset: EXTERNAL_ASSET_ISSUER, TREASURY_PUBLIC, TREASURY_SECRET (a funded testnet account)
   cd .. && ./anchor-service/scripts/dev.sh                # builds the images and starts infrastructure/docker/platform.yml
   ```
   Services: founder console `http://register.localhost:4001`, admin console `http://admin.localhost:4002`, platform-api `:4000`, provisioner `:3002`, aggregator `:3005`.
   If port 5432 is already used on your machine, move the database to another host port with a local compose override (do not edit the committed file).
3. **Keys you can get for free:** a DIDIT **sandbox** application (sandbox sessions are not billed; the Basic KYC workflow is the default) and Razorpay **test-mode** keys (`rzp_test_…`). Use test keys only.
4. **Get an anchor**, as a user would: register in the founder console, an admin approves in the admin console (dev login `admin` / `admin`), then open the invite link, redeem it, and launch. Provisioning takes about a minute.
5. **Where emails go:** nothing is emailed in dev. The platform prints every email, including the sign-in OTP, in its log:
   ```bash
   docker logs --since 5m nordstern-platform-platform-api-1 2>&1 | grep '\[email\]' | grep -v link
   ```
6. A provisioned anchor `<slug>` is served at:
   - customer app: `http://<slug>.anchors.127.0.0.1.sslip.io` (needs internet for the DNS name)
   - operator console: `http://console-<slug>.anchors.127.0.0.1.sslip.io`
   - hosted anchor pages: opened from a deposit started by the customer app or the SDK example app.

### D. A faster route to the customer app and console (stubbed login)
`demo/local/demo.sh gaian --serve <testnet G address>` starts the customer app (login stub at `http://localhost:9100/__login`) and the operator console (`http://localhost:9100/__operator`). It uses labelled identity stubs, so **only "Pay abroad" is verified in it**; other customer pages may show empty or error states **(unverified)**. See `demo/local/gaian/README.md`.

### Test data for the payment screens
- **Razorpay test mode:** UPI id `success@razorpay` succeeds and `failure@razorpay` fails. The two international test cards from Razorpay's docs are **rejected** on our test account ("International cards are not supported"); use UPI.
- **DIDIT sandbox** returns a made-up identity (the customer is greeted as "Carmen"). That is expected.
- **Wallet:** a Stellar wallet extension on **Testnet** with a USDC trustline for the anchor's issuer (the hosted page shows the issuer). The SDK example app's **dev wallet** is a throwaway in-browser key.
- **Deposit limits** are in the anchor's **asset** (USDC). On the anchor used for testing the minimum was 200 USDC, so ask for 200 or more.

---

## 4. Screen catalogue

For each screen: address, how to reach it, the code file, and what states to design (empty, loading, error). Screen size is the line count of the file, a rough guide to effort.

### 4.1 Customer app (`anchor-template/anchor-client`)
Entry `app/page.tsx` redirects: signed in to `/home`, otherwise `/login`. The signed-in shell (side navigation on desktop, bottom bar on mobile) is `app/(app)/layout.tsx`.

| Screen | Address | Reach it by | Code | Lines | States to design |
|---|---|---|---|---|---|
| Sign in | `/login` | Opening the app signed out | `app/login/page.tsx` | 245 | Email step, six-box OTP step (`OtpBoxes` near the bottom), wrong or expired code, resend |
| Home | `/home` | After sign-in | `app/(app)/home/page.tsx` | 241 | Not verified (locked Buy / Sell), verified, zero balance, "Get started" checklist, live rate card |
| Verify identity | `/verify` | Locked Buy / Sell on Home, or the checklist | `app/(app)/verify/page.tsx` | 195 | Intro, in progress, approved, declined or "Try again" with contact support |
| Buy | `/buy` | Home, quick action | `app/(app)/buy/page.tsx` | 480 | Amount entry, quote, limits error, locked until verified |
| Sell | `/sell` | Home, quick action | `app/(app)/sell/page.tsx` | 304 | Amount, bank details, quote, locked until verified |
| Pay abroad | `/pay` | Navigation item (always shown; if the anchor has not enabled QR payments the page says "International payments are not enabled for this anchor") | `app/(app)/pay/page.tsx` plus `lib/pay.ts`, `lib/qrpay-vendored` | 214 | Not-enabled message, connect wallet, identity, QR input, quote and countdown, review (exact USDC, fees, "may not be recoverable" notice), signing, delivered, expired quote |
| Activity | `/transactions` | Navigation | `app/(app)/transactions/page.tsx` | 173 | Empty ("No transactions yet"), list, filters |
| Transaction detail | `/transactions/<id>` | A row in Activity | `app/(app)/transactions/[id]/page.tsx` | 101 | Pending, completed, expired, with explorer link |
| Profile | `/profile` | Navigation, avatar | `app/(app)/profile/page.tsx` | 277 | **Wallets: link, prove ownership, remove**; name; sign out. Linking logic in `lib/link-wallet.ts` |
| Support | `/support` | Navigation | `app/(app)/support/page.tsx` | 67 | FAQ accordion, contact |

Related: `lib/passkey.ts` (passkey wallet), `lib/wallet.ts` (connect), `components/customer-context.tsx` (the signed-in customer), `components/brand-context.tsx`.

### 4.2 Hosted anchor pages (`anchor-template/business-server/src/sep24.ts`)
These are what a customer sees after pressing "Open anchor page" from a wallet or the SDK. They are **HTML strings built in TypeScript** (a single `page(title, body)` helper at about line 43 holds the shared CSS and layout). They are the least designer-friendly code in the project: edit the template strings, rebuild the business-server image, and re-provision the anchor to see a change. Treat them as one product surface and consider moving them into the customer app later.

Reach them by starting a deposit or withdrawal for a signed-in wallet (SDK example app, a wallet, or `demo/local/flow.mjs`) and following the interactive link. Address: `<anchor host>/sep24/interactive?transaction_id=…`.

| Screen (page title) | When it appears | Code (function or approximate line) |
|---|---|---|
| Verify your identity | KYC required, "Verify my identity" starts DIDIT | `kycGatePage` (about line 206) |
| Amount entry | Start of a deposit | `amountFormPage` (about line 248), posts to `/sep24/interactive/amount` |
| Add a USDC trustline | The wallet cannot yet receive the asset. Shows the official issuer and the user's address | inside `GET /interactive`, about line 584 |
| Payment (Razorpay checkout) | Deposit payment | inside `GET /interactive` (about line 640, loads Razorpay's script) |
| Quote expired | The locked rate ran out | about line 440 |
| Could not start payment, Pricing unavailable, Limit exceeded, Service paused | Error states of the above | about lines 481, 514, 537, 562, 622 |
| Deposit complete / Completing your deposit | Result (shows delivered amount, rate and explorer link) | about lines 826, 835, 843 |
| Withdrawal: locked amount, confirm, waiting for transfer, payment required | Withdrawal flow | `lockedWithdrawalPage` (about line 438), about lines 685 to 813 |
| Transaction / more info | Linked from wallets (`/sep24/more-info`) | `GET /more-info`, about line 956 |

### 4.3 Operator console (`anchor-template/console`)
Address: `http://console-<slug>.anchors.127.0.0.1.sslip.io`. Sign in with the founder's email and an OTP (see section 3C step 5). `/` redirects to `/overview`. Shell: `components/console-shell.tsx`, navigation: `components/nav.tsx`, anchor name and asset: `components/anchor-context.tsx`.

| Screen | Address | Code | Lines | Notes |
|---|---|---|---|---|
| Sign in | `/login` | `app/login/page.tsx` | 76 | Email then OTP |
| Overview | `/overview` | `app/(app)/overview/page.tsx` | 337 | Totals, chart ("Not enough activity to chart yet"), recent transactions, treasury balances, system and providers status |
| Activity | `/activity` | `app/(app)/activity/page.tsx` | 96 | Live feed |
| Transactions | `/transactions` | `app/(app)/transactions/page.tsx` | 213 | Tabs: All, Deposits, Withdrawals, In progress; detail panel `components/detail-panel.tsx` |
| Customers | `/customers` | `app/(app)/customers/page.tsx` | 167 | KYC state |
| Treasury | `/treasury` | `app/(app)/treasury/page.tsx` | 101 | Balances, emergency stop |
| QR payments | `/qr-payments` | `app/(app)/qr-payments/page.tsx` | 115 | "Not enabled for this anchor" empty state, or payments and review queue |
| Compliance cases | `/compliance` | `app/(app)/compliance/page.tsx` | 147 | |
| Withdrawal reviews | `/reviews` | `app/(app)/reviews/page.tsx` | 163 | |
| Audit log | `/audit` | `app/(app)/audit/page.tsx` | 66 | Hash-chained entries. **The actor is shown as a raw id** |
| Pricing and limits | `/pricing` | `app/(app)/pricing/page.tsx`, `components/price-oracle-card.tsx` | 144 | Fees and limits form, fee tiers, **Reflector price oracle card** and its audited configuration form |
| API keys | `/api-keys` | `app/(app)/api-keys/page.tsx` | 130 | |
| Webhooks | `/webhooks` | `app/(app)/webhooks/page.tsx` | 20 | **Placeholder** ("coming soon", `components/coming-soon.tsx`) |
| Credentials | `/credentials` | `app/(app)/credentials/page.tsx` | 245 | Payment-provider credentials |
| Reports | `/reports` | `app/(app)/reports/page.tsx` | 96 | |
| Team | `/team` | `app/(app)/team/page.tsx` | 121 | |
| Settings | `/settings` | `app/(app)/settings/page.tsx` | 133 | Logo upload; name, slug, asset are read-only after launch |

### 4.4 Founder console (`platform/founder-console`)
Address: `http://register.localhost:4001` (or `:3000` in dev). Sign in is email and OTP.

| Screen | Address | Code | Lines | Notes |
|---|---|---|---|---|
| Apply (the registration wizard) | `/` | `app/(register)/page.tsx` plus `components/onboarding/steps/` (`BusinessProfile`, `FounderProfile`, `ProductRails`, `ReviewSubmit`), `ConfirmSubmitModal.tsx`, `SidebarSteps.tsx` | 242 | Validation rules in `lib/validations/onboarding.ts` |
| Sign in | `/login` | `app/(auth)/login/page.tsx` | 68 | |
| Redeem the invite and launch | `/redeem?token=…` | `app/(redeem)/redeem/page.tsx` | **867** | The longest screen in the product: asset choice, limits, brand, payment credentials, review ("Ready to launch"), then the provisioning progress steps (`STEPS` near line 60). Good candidate for splitting into components |
| Overview | `/overview` | `app/(app)/overview/page.tsx` | 101 | The founder's anchors |
| Wallet | `/wallet` | `app/(app)/wallet/page.tsx` | 373 | |

### 4.5 Admin console (`platform/admin-console`)
Address: `http://admin.localhost:4002`. Dev login `admin` / `admin` (defaults; real deployments must change them). Shell: `components/shell.tsx`, navigation: `lib/nav.ts`. In `lib/nav.ts` each item is marked `live` or `unwired`.

| Screen | Address | Code | Lines | Status |
|---|---|---|---|---|
| Sign in | `/login` | `app/login/page.tsx` | 78 | live |
| Overview | `/` | `app/(dash)/page.tsx` | 129 | live |
| Applications | `/applications` | `app/(dash)/applications/page.tsx`, `components/application-drawer.tsx` | 209 | live (review and approve) |
| Audit log | `/audit` | `app/(dash)/audit/page.tsx` | 117 | live |
| Anchors, one anchor | `/anchors`, `/anchors/<id>` | `app/(dash)/anchors/page.tsx`, `.../[id]/page.tsx` | 98, 169 | live (detail partly placeholder) |
| Provisioning | `/provisioning` | `app/(dash)/provisioning/page.tsx` | 103 | live |
| Organizations, one org | `/organizations`, `/organizations/<id>` | `app/(dash)/organizations/...` | 65, 146 | live |
| Operators | `/users` | `app/(dash)/users/page.tsx` | 95 | live |
| Customers | `/customers` | `app/(dash)/customers/page.tsx` | 69 | live |
| Credentials | `/credentials` | `app/(dash)/credentials/page.tsx` | 131 | live |
| Anchor health, Reconciliation, Compliance | `/health`, `/alerts`, `/compliance` | `app/(dash)/<name>/page.tsx` | 56, 59, 60 | **unwired placeholders** (`components/scaffold.tsx`) |
| Infrastructure, Notifications, Billing | `/infrastructure`, `/notifications`, `/billing` | `app/(dash)/<name>/page.tsx` | 53, 48, 48 | use the placeholder scaffold |

### 4.6 SDK example app, "the demo app" (`packages/sdk/examples/nextjs`)
A single page, `app/page.tsx` rendering `components/Demo.tsx`. Start it with `demo/local/demo.sh sdk-app start` (port 3205) or `npx next dev -p 3100` with the variables from section 3B. Steps are numbered on screen:

| Block | Code | What it shows |
|---|---|---|
| Header, wallet connect | `components/Demo.tsx`, `lib/wallets.ts` | A testnet badge, "Connect wallet" (a Stellar wallet browser extension; the team's Freighter now appears as Varial Wallet, per the owner), "Use dev wallet" (throwaway key) |
| 1 Discover anchors | `components/Demo.tsx`, `lib/client.ts` | List of anchors from the aggregator with asset, rail, availability |
| 2 Compare quotes | `components/Demo.tsx` | Buy or Sell, amount, ranked quotes |
| 3 Authenticate (SEP-10) | `components/Demo.tsx` | Sign-in with the wallet, expiry time |
| 4 Deposit or withdraw | `components/TransactPanel.tsx`, `components/Timeline.tsx`, `components/ApprovalDialog.tsx` | Start, the "Finish in the anchor's page" notice with its button, a live status timeline, completion, and the payment approval dialog for withdrawals |
| Passkey panel | `components/PasskeyPanel.tsx`, `lib/passkey.ts` | Gasless passkey wallet and SEP-45 sign-in (needs the relayer: `demo/local/demo.sh relayer start`) |
| Recovery panel | `components/RecoveryPanel.tsx` | Backup signer and recovery |

Styling is a single `app/globals.css` (dark theme). This app is an example for developers, so keep it small and readable.

### 4.7 Marketing site (`apps/landing`)
`npm run dev`. The home page (`public/nordstern.html`, served at `/`) is generated: edit `live/` and run `node live/build.mjs` (see [`docs/design/DESIGN.md`](../design/DESIGN.md)). The other pages are `app/<name>/page.tsx`, built from `components/page.tsx` (`Page`, `Section`, `Rows`, `Links`, `Prose`, `Close`) and styled by `app/pages.css` and `public/site/site.css`. `drawing=` picks the moving isometric drawing (a close-up of one scene: `bank`, `server`, `wallet`, or the whole `map`, from `public/site/iso/`, written by `packages/design-system/sync.mjs`); `shot=` shows a real screen of the app instead. The copy describes the testnet pilot as it is; keep it that way.

### 4.8 Docs site (`apps/docs`)
`npm run dev`. Routes come from `app/(docs)/[[...slug]]` (one catch-all), and content from `apps/docs/content/docs/*.mdx`. Redesign the layout in `app/(docs)/layout.tsx` and `app/layout.tsx`.

### 4.9 Mobile app (`apps/mobile`) **(unverified)**
An Expo app with screens in `apps/mobile/app/`: tabs (`(tabs)/index`, `activity`, `anchors`, `settings`) and `deposit`, `withdraw`, `kyc`, `send`, `receive`, `swap`, `crossborder`, `anchor/[id]`, `asset/[sym]`. I did not run it and it is outside the hackathon demo. Ask before spending design time here.

---

## 5. Placeholder screens (do not redesign yet, or mark clearly)
Operator console `/webhooks`; admin console `/health`, `/alerts`, `/compliance` (unwired) and `/infrastructure`, `/notifications`, `/billing`, and parts of `/anchors/<id>`. The mobile app status is unknown.

## 6. UX problems found while testing (a starting list for the redesign)
Found on 2026-12-13 by using the product as a customer and as an operator.

1. **Operator console, Pricing:** the "Save configuration" button is greyed out with no explanation when the Note is empty. Show "Add a note (10+ characters) to save".
2. **Operator console, Audit log:** the actor is a raw id (`bfc1a6d1-…`). Show the person's name or email.
3. **Operator console, Pricing:** most fee, limit and threshold fields are **not applied** by the product; only the deposit minimum and maximum are enforced, in USDC. The page now says so. A real design should separate "enforced" from "recorded".
4. **Operator console, Transactions:** the "Out" column reads `$200.00` for USDC, which a customer could read as dollars in cash.
5. **Customer app, Home:** a customer with no linked wallet sees "0 USDC" and "No transactions yet" with no hint that linking a wallet (Profile) is the reason.
6. **Customer app, greeting:** with DIDIT's sandbox the customer is greeted by a made-up name. Fine for testing, confusing on video.
7. **Hosted anchor page, trustline:** it tells the user to add USDC in their wallet and reload, but wallets list many assets named USDC without showing the issuer. Consider a clearer picker, copy-the-issuer button and a "check again" action.
8. **SDK example app:** its own "Add trustline" button only appears for a status the anchor does not use, so the user must add the trustline by hand.
9. **Founder redeem screen:** it accepted a four-character payment secret without complaint; the failure only showed to customers later. Validate on entry.
10. **Dev OTPs** exist only in a log. A real deployment sends email; design the email too (`platform/api/src/lib/mailer`).

## 7. Wording that must stay true
- **Testnet and simulated rails are labelled.** Keep the Testnet badge. Payouts are a mock rail in this build; do not imply real money moves.
- Pay abroad: keep the exact USDC to seven decimals, the recipient, the fees, the countdown, and the notice that if the payment fails after approval the funds **may not be recoverable**. Keep the disabled approval once a quote has expired.
- Do not call the marketing site a deployment of the platform, and do not describe a rate as "live" unless its source is shown.
- Anything about KYC, fees or limits must match what the product enforces (section 6, item 3).

## 8. Working rules
- Branch from `main` (for example `design/<screen>`); do not push to `main` without review.
- **Before you commit a change to an app:** run `npm run build` in that app's folder, plus `npm run typecheck` (operator console, founder console, admin console and the SDK example app have it) or `npm run lint` (customer app and marketing site have it instead). The docs site has only `build`.
- A running anchor only changes after its **image is rebuilt and the anchor is re-provisioned**: `docker build -t nordstern/operator-console:dev anchor-template/console` (or `anchor-client`, `business-server`), then re-launch the anchor. Hot reload (`npm run dev`) avoids this while designing.
- Screenshots for the submission live in `docs/submission/screenshots/`; add new ones there.
- Never put keys, OTPs or personal data in screenshots. Test keys and the secrets file `anchor-service/.env.base` are **git-ignored**; keep it that way.
- Questions about behaviour (not looks): `docs/runbooks/B6-LiveIntegration.md` lists the known findings F1 to F5, and `docs/submission/Architecture.md` has the diagrams.
