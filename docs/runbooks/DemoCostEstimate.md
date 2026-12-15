# Testnet demo: estimated infrastructure cost (before provisioning)

Scope: the single isolated VM design in `DemoDeployment.md` (one EC2 instance, its own encrypted EBS, one Elastic IP, a delegated Route 53 zone, Secrets Manager under the demo prefix, one backup bucket). **No NAT gateway, no RDS, no load balancer, no extra services**: the instance sits in a public subnet with a public IP and a locked-down security group, which is the cheapest layout that meets the isolation requirements.

## What was verified and what was not
| Item | Price used | Status |
|---|---|---|
| EC2 t3.large / t3.xlarge / t3a.xlarge / m6i.large / m6i.xlarge / c6i.xlarge, Linux on-demand | $0.0832 / **$0.1664** / $0.1504 / $0.096 / $0.192 / $0.17 per hour | **Verified** (published rate card, us-east-1, checked 2026-12-12). **Mumbai (ap-south-1) prices could not be retrieved**: the source returned the same numbers for both regions, so they are treated as a baseline and a margin is added below |
| Public IPv4 address | $0.005 per hour ($3.65 per month) | Verified |
| Secrets Manager | $0.40 per secret per month, $0.05 per 10,000 API calls | Verified |
| Route 53 hosted zone / queries | $0.50 per month / $0.40 per million | Verified |
| Data transfer out | first 100 GB per month free | Verified |
| EBS gp3 ($0.08/GB-month), snapshots ($0.05/GB-month), S3 standard ($0.023/GB-month) | AWS public rate card values **not re-verified in this session** | Approximate: confirm in the AWS Pricing Calculator |
Regional uplift: Mumbai and other non-US regions are commonly somewhat more expensive than us-east-1, so the table shows a **+20% range** instead of a single figure. Re-price in the AWS Pricing Calculator for your actual region before approving.

## Monthly run rate (730 hours, instance always on)
| Line | Recommended (t3.xlarge, 4 vCPU / 16 GB) | Lean (t3.large, 2 vCPU / 8 GB) |
|---|---|---|
| EC2 | $121.5 | $60.7 |
| EBS gp3: 60 GB root + 40 GB data, encrypted | $8.0 | $8.0 |
| EBS snapshots (7 daily, incremental) | about $3 | about $3 |
| Elastic / public IPv4 | $3.7 | $3.7 |
| Secrets Manager (about 5 secrets + API calls) | about $2.0 | about $2.0 |
| Route 53 hosted zone + queries | $0.5 | $0.5 |
| S3 backup bucket (<5 GB) | <$0.2 | <$0.2 |
| Data transfer out (demo traffic) | $0 (under the 100 GB free tier) | $0 |
| **Total (us-east-1 baseline)** | **about $139 per month** | **about $78 per month** |
| **With the +20% regional margin** | **$139 to $167** | **$78 to $94** |

## For the actual window
The stack is needed from about Dec 13 (provisioning) to the end of judging, Dec 29 (17 days), plus teardown.
| Option | 17 days |
|---|---|
| Recommended t3.xlarge, always on | **about $80 to $96** (instance $68 + the rest about $12) |
| Lean t3.large, always on | about $45 to $54 |
| Recommended, stopped overnight (about 12 h/day, EBS and IP still billed) | about $50 to $60 |
Third-party items: Gaian sandbox, Razorpay test mode, Let's Encrypt: no charge. Resend and DIDIT sandbox depend on your plans (not verified here).

## Sizing note (why t3.xlarge is the default recommendation)
The host builds the images (Next.js builds are memory-hungry) and then runs Postgres, Traefik, the control-plane, platform-api, aggregator, two consoles and, for the one anchor, Anchor Platform (a JVM), business-server, customer app and operator console. 16 GB gives headroom; 8 GB works only if images are built elsewhere or swap is added, which I would rather not rely on a day before a deadline. The t3 family is burstable: sustained builds consume CPU credits, which is fine for a demo but not for a long soak test.

## Controls
- Tag every resource `Project=nordstern-testnet-demo`; set an AWS Budget alert at $100 and $150 (free) so a surprise is visible.
- A teardown list (instance, volumes, snapshots, Elastic IP, hosted zone, secrets, bucket, role) is part of the checklist, to be run after judging.
- Nothing else is created: no NAT gateway (it alone would add about $32 per month), no load balancer, no RDS.
