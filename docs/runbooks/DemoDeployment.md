# Testnet demo deployment: requirements, questions and exact commands (for review)

Nothing here has been run. Target: an isolated, public, **testnet-only** demo under a dedicated subdomain of `nordstern.live` (default `testnet.nordstern.live`), on its own VM and its own database, with valid TLS. Existing Nordstern anchors, databases and secrets are not touched.
Target dates: **submission readiness Dec 18, deadline Dec 20, 2026.** Suggested schedule at the end.

## 1. Infrastructure requirements (please confirm each before I provision anything)

| # | Requirement | Why / detail | Owner |
|---|---|---|---|
| I1 | **One new VM**, Ubuntu 22.04/24.04 LTS, **4 vCPU / 8 GB RAM / 60 GB SSD** minimum (images are built on the host; each provisioned anchor adds 4 containers). Same cloud/region as existing Nordstern infra if you want to reuse the VPC | the control-plane drives the local Docker daemon, so everything runs on one host | YOU |
| I2 | **Public IPv4**, security group: inbound **80 and 443 only**; SSH only from your IP. Nothing else published (the overlay publishes only Traefik) | database, control-plane, platform-api are on the private Docker network | YOU |
| I3 | **DNS**: `A testnet.nordstern.live → <VM IP>` and a **wildcard** `A *.testnet.nordstern.live → <VM IP>` | hostnames: `api.`, `register.`, `admin.`, `<slug>.`, `console-<slug>.` under the demo domain | YOU |
| I4 | **TLS** by Let's Encrypt per hostname (TLS-ALPN-01 on port 443): no wildcard certificate and no DNS-provider credentials needed. Needs an ACME contact email | certificates are issued on first request per host (about 5 hosts plus 2 per anchor) | YOU give the email |
| I5 | **Time sync (chrony/systemd-timesyncd) enabled** | Gaian rejects requests when the clock is off by more than ~60 s; Stellar time bounds also depend on it | ME checks, YOU enable if absent |
| I6 | **Secrets backend**: real **AWS Secrets Manager** via the VM's IAM instance role, under the dedicated prefix `nordstern-testnet-demo` (the role's policy limited to that prefix, so it cannot read other anchors' secrets). Alternative if you prefer no AWS: LocalStack with persistence is **not** available in the community image, so a restart would wipe anchor credentials: not recommended | per-anchor PSP credentials never go in Postgres | YOU create role/policy; I give you the exact policy JSON |
| I7 | **Email provider** (Resend) API key for OTP and onboarding emails, and a verified sender | without it OTP codes are only logged | YOU |
| I8 | **Outbound HTTPS** to: Horizon testnet, Soroban testnet RPC, Friendbot, the hosted relayer (OpenZeppelin Channels testnet), `sandbox.gaian.network`, DIDIT, Razorpay, Resend, Let's Encrypt, Docker Hub / GHCR (stellar/anchor-platform:5.0.1, postgres, traefik) | | YOU confirm no egress filter |
| I9 | **Backups**: nightly `infrastructure/scripts/backup.sh` of the 4 platform DBs + each anchor DB to a bucket, plus a snapshot of the config directory; retention 7 days is enough for a demo | `Recovery.md` | YOU provide the bucket; I schedule it |
| I10 | **Monitoring (minimum)**: a status check on `https://api.<domain>/health` and the console QR page; alert to you on failure | the console already shows review/stuck counts | YOU choose the channel |
| I11 | **Images are built on the VM** (no registry push, nothing published). The repository is cloned onto the VM read-only (deploy key or HTTPS) from the **new clean repository** | | YOU give read access |

### Questions I need answered
1. Domain: is `testnet.nordstern.live` the exact demo domain? Who controls DNS for `nordstern.live`?
2. Cloud and region of the existing infra (the compose defaults to `ap-south-1`)? May I assume AWS?
3. Resend: do you have a verified sender for `nordstern.live`?
4. **Rails (D3):** do you have DIDIT credentials (API key, workflow id, webhook secret) and Razorpay **test-mode** key id/secret? Use a **dedicated sandbox DIDIT application** for the demo (the control-plane injects one DIDIT account into every anchor it provisions; do not reuse a production account or webhook secret). If either is missing, see section 1a: the fallback is **not available in the code today**.
5. ~~Treasury source~~: decided, **Friendbot** (testnet). Payout: **mock** (decided).

### 1a. Correction: "simulated rails" are not possible today
I wrote earlier that an anchor could be provisioned on clearly labelled simulated providers. **That is not true of the current code**, and I am correcting it before anyone relies on it:
- `platform-api` `resolveAdapters`/`redeem` (the standing no-mock-rails rule of 2026-07-10) forces `KYC=didit` for every launched anchor and **refuses to launch** without Razorpay credentials; only the payout may be mock (`cashfree` optional).
- Without a DIDIT key the anchor's business-server refuses to start; there is no "SIMULATED RAILS" label anywhere in the customer app.
- So if DIDIT sandbox or Razorpay test credentials are not available, the anchor **cannot be provisioned** until a small, testnet-only change exists. It is **not implemented** (feature freeze) and needs your explicit go. Its scope if you give the go: a platform-api flag `ALLOW_SIMULATED_RAILS=true`, honoured **only** when `STELLAR_NETWORK=TESTNET` (the process refuses to start otherwise), that lets redeem accept mock KYC and a mock on-ramp; the anchor records `rails: simulated`; the customer app and operator console show a permanent banner "SIMULATED RAILS: testnet demo, no real identity or money"; mainnet guards (`bootGuard`) stay unchanged and keep refusing mock rails; tests for each of those. Estimated half a day including tests.
- **Decision point: Dec 14.** If DIDIT sandbox + Razorpay test credentials are not in hand by then, tell me whether to build the waiver; provisioning is scheduled for Dec 15.

### 1b. AWS isolation design (existing AWS, nothing shared with production anchors)
| Concern | Design |
|---|---|
| Account | Best: a separate AWS account/OU for sandbox. If everything must stay in the production account, apply every row below |
| Network | A **new VPC** (or at minimum a new subnet) with **no peering / transit-gateway / endpoint** to the production VPC. Security group: inbound 80 and 443 from anywhere, 22 only from your IP (or use SSM Session Manager and open no SSH). No RDS, no ElastiCache: the demo uses its own Postgres container on its own encrypted EBS volume |
| Identity | A dedicated instance role `nordstern-testnet-demo-ec2` with **only** the policy below. No access keys on the host |
| Secrets | AWS Secrets Manager under the dedicated prefix `nordstern-testnet-demo/` (compose sets `SECRETS_PREFIX`); the policy cannot see any other secret |
| DNS | Preferred: delegate `testnet.nordstern.live` to its own Route 53 hosted zone (NS records in the parent), so nothing in the demo can touch production DNS. TLS needs no DNS credentials (TLS-ALPN-01) |
| Storage | Encrypted gp3 60 GB root + a separate encrypted data volume for Postgres and the config dir; nightly DLM snapshots (7 days). Backup bucket `nordstern-testnet-demo-backups` (private, encrypted, lifecycle 14 days) |
| Tagging / cleanup | Tag everything `Project=nordstern-testnet-demo, Env=testnet`; a written teardown list so the whole demo can be deleted after the hackathon |
| Logging | CloudWatch agent optional; the minimum is `docker logs` retained 7 days and the console QR/health pages |

Instance-role policy (Secrets Manager only for this prefix, backups only for this bucket, SSM for shell access without SSH):
```json
{ "Version": "2012-10-17", "Statement": [
  { "Sid": "DemoSecretsOnly", "Effect": "Allow",
    "Action": ["secretsmanager:CreateSecret","secretsmanager:PutSecretValue","secretsmanager:GetSecretValue","secretsmanager:DescribeSecret","secretsmanager:DeleteSecret","secretsmanager:TagResource"],
    "Resource": "arn:aws:secretsmanager:<region>:<account-id>:secret:nordstern-testnet-demo/*" },
  { "Sid": "DemoBackupsOnly", "Effect": "Allow", "Action": ["s3:PutObject","s3:GetObject","s3:ListBucket"],
    "Resource": ["arn:aws:s3:::nordstern-testnet-demo-backups","arn:aws:s3:::nordstern-testnet-demo-backups/*"] }
] }
```
Attach the AWS-managed `AmazonSSMManagedInstanceCore` policy for Session Manager. The code uses exactly these five Secrets Manager actions (create, get, put, describe, delete); it never lists secrets.
Decided: treasury = **Friendbot**, payout = **mock provider**, network = testnet only.

## 2. Environment file `.env.demo` (git-ignored; never committed; values supplied by you or generated on the VM)
```
DEMO_DOMAIN=testnet.nordstern.live
ACME_EMAIL=<ops mailbox>
DEMO_DB_PASSWORD=<openssl rand -hex 24>
PLATFORM_JWT_ACCESS_SECRET=<openssl rand -hex 32>
PLATFORM_JWT_REFRESH_SECRET=<openssl rand -hex 32>
SERVICE_SECRET=<openssl rand -hex 24>
AGGREGATOR_SERVICE_SECRET=<openssl rand -hex 32>
CP_SERVICE_PASSWORD=<openssl rand -hex 24>
CP_JWT_SECRET=<openssl rand -hex 24>
ADMIN_USERNAME=<not "admin">   ADMIN_PASSWORD=<>= 16 chars>
RESEND_API_KEY=<>   EMAIL_FROM=<verified sender>
WALLET_PROOF_SIM_ACCOUNT=<funded testnet public key>
SEP45_WEB_AUTH_CONTRACT_ID=<live testnet web_auth contract; infrastructure/testnet-contracts/contracts.json>
SECRETS_PREFIX=nordstern-testnet-demo   AWS_REGION=<region>
DIDIT_API_KEY / DIDIT_WORKFLOW_ID / DIDIT_WEBHOOK_SECRET   (if D3 = real)
MASTER_KEK=<from `node scripts/setup-base.mjs`>   ANCHOR_CONFIG_HOST_ROOT=<abs path>
```
The compose overlay `infrastructure/docker/demo-testnet.yml` **refuses to start** when a required secret is missing. It hard-sets `STELLAR_NETWORK=TESTNET`, publishes only ports 80/443, forces `COOKIE_SECURE=true`, uses a local Postgres on its own volume (never RDS), parks LocalStack, and derives every hostname from `DEMO_DOMAIN`. Its merge was validated with `docker compose config` (only Traefik publishes ports; no default DB password remains).
The Gaian sandbox pair is **not** set here: it is a per-anchor secret stored through the platform's SecretStore when the anchor is provisioned (or injected into that anchor's business-server environment), never in a compose file.

## 3. Exact command sequence (on the VM, after your approval of each phase)

**Phase A: host preparation**
```bash
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git chrony jq curl postgresql-client
sudo systemctl enable --now docker chrony && chronyc tracking | head -3          # offset must be well under 1 s
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw --force enable
git clone --depth 1 <new-clean-repo-url> nordstern && cd nordstern && git checkout <release tag>
```
**Phase B: secrets and keys**
```bash
cd anchor-service && node scripts/setup-base.mjs && cd ..        # writes MASTER_KEK + config dir (copy into .env.demo)
umask 077 && $EDITOR .env.demo                                    # fill section 2; chmod 600
node infrastructure/testnet-contracts/check.mjs                   # all testnet contracts live (else: ensure.mjs)
```
**Phase C: images**
```bash
docker build -t nordstern/business-server:dev anchor-template/business-server
docker build -t nordstern/operator-console:dev anchor-template/console
docker build -t nordstern/anchor-client:dev    anchor-template/anchor-client      # NEXT_PUBLIC_E2E_WALLET is not set (CI guard)
docker pull stellar/anchor-platform:5.0.1
```
**Phase D: platform stack (isolated testnet)**
```bash
docker compose -f infrastructure/docker/platform.yml -f infrastructure/docker/demo-testnet.yml --env-file .env.demo config >/dev/null   # validates every required secret
docker compose -f infrastructure/docker/platform.yml -f infrastructure/docker/demo-testnet.yml --env-file .env.demo up -d --build
docker compose -f infrastructure/docker/platform.yml -f infrastructure/docker/demo-testnet.yml --env-file .env.demo ps
curl -fsS https://api.testnet.nordstern.live/health && curl -fsS https://register.testnet.nordstern.live/ -o /dev/null -w '%{http_code}\n'
```
Note the dev stack's `platform-migrate` runs `drizzle-kit push`; on this brand-new database that creates the whole schema including the contract-wallet columns. (For an existing database use `drizzle-kit migrate`; do not mix on one database.)

**Phase E: relayer for passkey wallets** (`infrastructure/relayer/README.md`)
```bash
cd infrastructure/relayer && (npx wrangler dev --local --port 8787 &)            # proxy: localhost only
RELAYER_TICKET_SECRET=$(openssl rand -hex 24) GATEWAY_PORT=8788 ALLOWED_ORIGINS=https://<slug>.testnet.nordstern.live \
  RELAYER_UPSTREAM=http://127.0.0.1:8787/ node gateway.mjs &                      # run both under systemd in practice
# the same RELAYER_TICKET_SECRET + RELAYER_GATEWAY_URL go into the anchor's business-server environment
```
**Phase F: provision the fresh demo anchor** (founder journey through the real consoles, over TLS)
1. `https://register.testnet.nordstern.live` → apply (company, Stellar testnet, rails per D3).
2. `https://admin.testnet.nordstern.live` (operator) → approve → copy the invite link.
3. Redeem the invite with the slug (for example `demo`): the control-plane generates keys, funds them with friendbot, issues the asset, creates the anchor DB, starts Anchor Platform 5.0.1, business-server, customer app and operator console.
4. Add to the anchor's business-server environment (through the platform's per-anchor settings or its secret): `QRPAY_ENABLED=true`, `QRPAY_PROVIDER=gaian`, `GAIAN_SANDBOX_API_KEY`, `GAIAN_SANDBOX_SECRET_KEY`, `RELAYER_GATEWAY_URL`, `RELAYER_TICKET_SECRET`, `QRPAY_CREDENTIAL_SHARERS=1`; recreate only that anchor's business-server container.
**Phase G: verification**
```bash
D=demo.testnet.nordstern.live
curl -fsS https://$D/.well-known/stellar.toml | grep -E 'NETWORK_PASSPHRASE|WEB_AUTH_FOR_CONTRACTS_ENDPOINT|SIGNING_KEY'
curl -sI https://$D/ | grep -i strict-transport || true
curl -s -o /dev/null -w '%{http_code}\n' https://$D/biz/customer/pay/config          # 401 anonymous
curl -s -o /dev/null -w '%{http_code}\n' https://$D/biz/admin/qrpay/health           # 401 anonymous
curl -sI -X POST https://api.testnet.nordstern.live/api/v1/customer/auth/request-otp -H 'content-type: application/json' -d '{"email":"probe@example.com"}' | grep -i 'set-cookie' || true   # cookies Secure; HttpOnly after login
# B6 core (B6-LiveIntegration.md Part A steps 1-5, 7, 9), e.g. the automated suites:
( cd packages/sdk && NORDSTERN_AGGREGATOR_URL=https://api.testnet.nordstern.live/aggregator NORDSTERN_ANCHOR_ID=<anchor id from /aggregator/v1/anchors> npm run test:integration )
```
Then the smoke tests in `OperationalChecklist.md` phase 6 (INR deposit/withdrawal, passkey buy and tracking, Pay abroad, review queue empty).

## 4. Suggested schedule (deadline Dec 20, readiness target Dec 18)
| Day | Work |
|---|---|
| Dec 13 (today+1) | You: answers to section 1 questions, VM + DNS + IAM + Resend + credentials rotated. Me: new clean repository content verified, upstream request prepared |
| Dec 14 | Me: phases A to D. Verify TLS, cookies, anonymous 401s |
| Dec 15 | Me: phases E and F (fresh anchor + relayer). Core B6 steps 1 to 3 |
| Dec 16 | B6 interactive steps, passkey, Pay abroad, INR smoke; fix anything found |
| Dec 17 | Buffer; backups verified; demo script rehearsed; freeze |
| Dec 18 | **Submission-ready** (go/no-go in `OperationalChecklist.md`) |
| Dec 19-20 | Reserve only |
Anything that slips pushes into the reserve; if infrastructure is late, the fallback is a local demo run (the stack already runs locally) with recorded evidence.
