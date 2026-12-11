# Passkey wallets: shared wallet origin (research + recommendation)

**Status: research only. Not implemented.** Today each anchor origin runs its own WebAuthn ceremonies with `rpId` = its own host (`NEXT_PUBLIC`-configurable in the kit), so a customer has a separate passkey wallet per anchor. This note decides how to get one wallet across anchors without giving up tenant isolation.

## Facts established
- **Wallet address is origin-independent.** The Smart Account Kit derives it as `hash(preimage{ deployer, salt = hash(credentialId), network })` (verified in `smart-account-kit/dist/utils.js`). The same passkey on any origin that can *use* that credential yields the same `C…` address. Portability is therefore purely a question of **which origins may ask for that passkey** (the WebAuthn `rpId`).
- **rpId rules** (WebAuthn L3): an explicit rpId must be a registrable-domain suffix of the page origin, so `rpId=example.com` works from every subdomain with no extra mechanism, `wallet.example.com` works only from `wallet.example.com`, and unrelated custom domains can never use `example.com`.
- **Related Origin Requests** (`/.well-known/webauthn` with an `origins` list; Chrome allows 5 distinct registrable labels, many subdomains of one domain count as one): supported in Chrome and Safari (web.dev, Jan 2026); Firefox has a positive standards position (Mar 2026) but I could not verify it has shipped. Anchors on their own custom domains each cost one label.
- **Cross-origin iframes**: WebAuthn is disabled by default in them (`publickey-credentials-get/create` Permissions Policy, default `self`); per-browser support unverified.
- **Anyone who can run script on an origin allowed to use an rpId can request assertions for it** (the origin is checked by the *server*, not the browser). Tenant isolation therefore equals the weakest origin in the allowed set.

## Options
| | Portability | Tenant isolation / phishing | Cost / risk |
|---|---|---|---|
| A. Per-anchor rpId (current) | none (one wallet per anchor) | best: a compromised anchor origin can only touch its own passkeys | none |
| B. rpId = parent domain (`nordstern.live`) | all `*.nordstern.live` anchors | **weak**: any subdomain XSS or takeover (and every tenant page) can request assertions for every customer; custom domains impossible | trivial to build; wrong risk profile |
| C. rpId on each tenant + Related Origin Requests | across the listed origins | every listed origin can request every credential; 5-label cap; Firefox unverified | medium |
| **D. Dedicated top-level wallet origin** (`wallet.nordstern.live`, rpId = that host) used by popup/redirect | **all anchors, including custom domains** | **strong**: tenant pages never run a WebAuthn ceremony and cannot request assertions; they can only ask the wallet app to sign a specific request, which the wallet shows (with the requesting origin) for approval | medium: a small wallet web app + a message/redirect protocol |

## Recommendation: D
- **Wallet origin owns the passkey.** `wallet.nordstern.live` (rpId = that exact host, not the parent domain). Anchors embed no passkey logic; they open the wallet in a **popup or full-page redirect** (not an iframe: no Permissions-Policy dependence, and the passkey prompt is always attributed to the same, user-recognisable origin).
- **Protocol**: anchor → wallet: `{ request: 'sep45-login' | 'sign-auth-entry' | 'create', origin, challenge/entry, nonce }`; the wallet validates the *requester's origin against that anchor's registered domains* (registry), renders "**<anchor> wants to <action>**" with what is being authorised, performs the passkey ceremony, returns only the signed entry. The wallet origin runs the same SDK SEP-45 validation before signing, so a hostile anchor cannot get an arbitrary entry signed.
- **Isolation**: tenants share nothing but the wallet origin; compromising one anchor cannot mint assertions; the wallet app's CSP/dependencies are the single high-value surface and are small and audited. Bind each approval to (anchor, contract, rule id) and require user verification (`userVerification: required`).
- **Recovery** stays as built: an offline backup key in a token-scoped rule (see the passkey runbook), which also works when the wallet origin is unavailable.
- **Migration**: keep A until the wallet app exists. A wallet created under rpId=A cannot be used under D (different rpId ⇒ different credential); D wallets are new wallets. For testnet this is free.
- **Costs/limits to plan for**: popup blockers (open on a user gesture), a registry lookup for allowed requester origins, custom-domain anchors work without ROR, mobile later needs Apple associated-domains / Android asset-links for the *wallet* origin only.

## Not verified
Per-browser version numbers for ROR and iframe policy; Firefox shipping status; how the kit's `allowedOrigins` interacts with a popup-mediated flow (needs a spike before building D).

## Current state (explicit limitation)

Cross-anchor passkey portability is **not provided today**. Wallets are bound to each anchor's own origin (rpId), so one customer has
one wallet per anchor and the SDK's passkey wallets are scoped to the integrating app's origin. The shared wallet origin above is
researched and recommended but its implementation is deferred. See `apps/docs/content/docs/engineering/passkey-wallets.mdx`.
