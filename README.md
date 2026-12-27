# Resilio distributed systems lab

Open the [Fault lab](https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/monitor/fault-lab) to run isolated simulations, or [Nodes & traffic](https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/monitor#cloud-nodes) for real AWS checks. See [failure coverage and operating limits](infra/FAULT-LAB.md) before testing.

Cloud Phase 1 runs two Docker application servers in different Mumbai Availability Zones. The dashboard shows real cloud health, browser render completion, per-zone test traffic, server failure controls and a four-hour session timer. See [the deployment guide](infra/PHASE1-README.md). The separate laptop Kubernetes deployment is paused; its configuration is preserved in `k8s/` for later use.

React storefront with a PostgreSQL-backed product catalog and simulated checkout. No payments are processed.

Live website and public API Gateway: https://zqz0qajvzc.execute-api.ap-south-1.amazonaws.com/

Monitoring: https://ap-south-1.console.aws.amazon.com/cloudwatch/home?region=ap-south-1#dashboards/dashboard/Resilio

## Resilio dashboard and Docker delivery

Custom dashboard: https://zqz0qajvzc.execute-api.ap-south-1.amazonaws.com/monitor

The AWS dashboard password is stored locally in `.deploy/dashboard-access.txt`. It is separate from your AWS credentials. The monitoring Lambda reads CloudWatch metrics, alarm states and history. Its authenticated `/api/lab` route controls the lab session, two tagged EC2 servers, traffic tests and isolated simulations through a dedicated controller. CloudWatch charts can lag by several minutes. Browser polling pauses while the tab is hidden. The AWS shutdown watchdog continues independently. Authenticated reads consume metered AWS API requests.

For a local Docker deployment:

```powershell
node scripts/setup-client.mjs
docker compose up -d --build
```

Open http://localhost:3000 for the store and http://localhost:3000/monitor for local monitoring. The local dashboard password is in `.secrets/dashboard`. Local process/database readings and AWS readings are labeled separately. PostgreSQL has no public host port and persists data in a named volume.

The tested client delivery is `deliverables/resilio-client-1.0.0.zip`. It includes Linux AMD64 Docker images, a Compose file, Windows/Linux startup scripts, source, a release manifest, checksums and verification records. It excludes deployment secrets and live customer databases. Read `CLIENT-README.md` for setup, backups and update instructions. The ZIP was loaded into an isolated fresh Docker deployment, and checkout and dashboard access were verified there.

The cloud application APIs now run in Docker on EC2, with Lambda routing and private RDS. Static website/dashboard files remain packaged in Lambda. The existing client Docker delivery is a separate portable deployment; it does not automatically migrate or remove AWS resources, and its previously built ZIP predates the new cloud controls.

## AWS deployment

The deployment uses Mumbai (`ap-south-1`):

- API Gateway provides public HTTPS. The existing Lambda function URL also remains usable.
- Static assets are packaged with the function. A private S3 bucket stores deployment packages.
- The Lambda router forwards catalog, checkout and health calls to two Docker app servers, one in `ap-south-1a` and one in `ap-south-1b`. If one server fails, eligible requests try the other. The app servers use a shared private Amazon RDS PostgreSQL 18.3 database.
- PostgreSQL runs in isolated subnets with no internet route, public address, or public database port.
- The application connects using IAM database authentication and verified TLS. The managed owner password remains in Secrets Manager.
- Demo orders use server-side pricing, input validation and idempotency keys. No public order-list or order-lookup API is exposed.

The application has two Availability Zones in one region; the shared database still has one copy and no failover. This remains a demonstration rather than a production availability guarantee. The database has encrypted storage, deletion protection and one-day automated backups. A separate minute-by-minute watchdog stops the two app servers and then RDS when the four-hour session expires. Disks, backups and small supporting-service costs can remain while stopped. The original database stack retains its bucket and snapshots its database on deletion; deletion protection must be deliberately disabled before removing the database.

## Monitoring

Open [CloudTrail](https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/monitor/cloudtrail) for recent management activity. The dashboard shows selected changes to the two Mumbai EC2 nodes, the primary and recovery databases, and the three Resilio Lambda functions. Select a day in India time or use the rolling 24-hour window. Expand a row for the API name and event ID. An accepted request can still fail later, so verify the outcome in the health dashboard.

The approved [read-only policy](infra/cloudtrail-policy.json) allows the monitoring role to look up account event history in Mumbai. The authenticated backend restricts displayed resources to the inventory in [audit_history.py](infra/audit_history.py). Update this inventory when replacing a server. It excludes raw payloads and personal identity fields, caches filtered results for a minute per warm process, and marks scans as partial after eight pages or an unreadable event. Use [AWS event history](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/view-cloudtrail-events.html) for the full regional record. The dashboard does not log SQL statements, customer orders or local Fault Lab simulations in CloudTrail. No trail, delivery bucket or event data store is required.

The `Resilio` CloudWatch dashboard shows website health, API invocations/errors/duration and PostgreSQL CPU/connections/free memory/free storage. A scheduled public HTTPS probe checks `/api/health` every five minutes. This endpoint runs `SELECT 1`, so an unhealthy database makes the health check fail.

CloudWatch alarms cover failed health probes, API exceptions, handled API 5xx errors, and low database memory/storage or sustained high CPU. Alarm states are visible in AWS; no email/SMS destination is configured. Logs retain request metadata, not order bodies; API and probe logs expire after 14 days.

The account currently requires AWS Support verification before creating CloudFront distributions. This demo uses the permitted Lambda HTTPS hosting service instead. Its static-file requests count toward the account's ten-execution concurrency limit; there is no CDN cache in this deployment.

At deployment verification, the public health check and checkout passed, but the 1 GiB database reported only roughly 70–90 MB of freeable memory and the low-memory alarm was active. The alarm has been retained. Review capacity before load testing or adding traffic; increasing the database size changes the monthly cost.

## Build and checks

```powershell
npm.cmd install
npm.cmd install --prefix server
npm.cmd run build
npm.cmd run test:api
npm.cmd run prepare:api
powershell -File scripts/package-api.ps1
node scripts/smoke.mjs https://YOUR-FUNCTION.lambda-url.ap-south-1.on.aws
```

The smoke check creates one clearly marked demo order. It checks the website, images, PostgreSQL connection, catalog, order persistence, authoritative pricing, retry behavior and invalid input handling.

`infra/aws-stack.json` describes the original `resilio-demo` stack, with reference changes for Phase 1. The new Phase 1 resources were provisioned through direct AWS APIs after CloudFormation rejected its deployment token; `infra/phase1-*.json` are reference templates, not the live ownership record. Read `infra/PHASE1-README.md` and the deployment inventory before changing or recreating infrastructure. The deployment bucket is `resilio-store-sitebucket-fsonys1m3qsm`, and the combined Lambda code is uploaded as `deploy/site-api.zip`. The owner database password stays in AWS Secrets Manager.

For later releases, build the frontend, package it with the API, upload the package as `deploy/site-api.zip`, and update `resilio-demo-api` from that S3 object. The combined archive contains `site/index.html`, `site/assets/`, `site/images/` and the server files at its root. The package omits the schema bootstrap handler. `scripts/package-api.ps1` produces this combined archive as `.deploy/api.zip`.

## Local development

For a local PostgreSQL installation, create a `resilio` database and initialize the same `products` and `orders` schema from `server/bootstrap.mjs`, then seed the eight products generated by `npm.cmd run prepare:api`. Use a local connection string through `DATABASE_URL` (do not commit it).

```powershell
$env:DATABASE_URL = 'postgresql://YOUR_USER:YOUR_PASSWORD@localhost:5432/resilio'
npm.cmd run dev:api
# In a second terminal:
npm.cmd run dev
```

Vite proxies `/api` to `127.0.0.1:3001`. PostgreSQL has been provisioned in AWS; no native database service is installed on the developer laptop.

## Cost

The earlier Lambda/RDS-only estimate does not include the new two-server lab. The current lab bills for two `t3.small` servers, RDS and public IPv4 addresses while running, plus retained disks and supporting services. Sessions are limited to four hours; this timer is not an AWS spending cap or a guarantee of free-tier eligibility. Database startup and shutdown take time, and stored data remains billable while stopped. Check actual credits and usage in AWS Billing before increasing capacity or daily hours.

## Running issue history

The AWS billing section is prepared and tested but **deployment is paused at the user's request**. It is not available on the live dashboard yet. See [billing status and staged-artifact details](infra/BILLING-STATUS.md) before changing monitoring code or deploying the current S3 packages.

`output/documents/Resilio_Issue_Log.docx` records real problems in simple words: what we tried, why it failed, and the solution. `docs/issue-log.json` is its editable history; `scripts/create-issue-log.py` regenerates the Word file. Project instructions in `AGENTS.md` require updating it during future coding and deployment work.
