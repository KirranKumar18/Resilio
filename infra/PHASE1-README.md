# Phase 1: real Mumbai servers

The user's revised scope is two real EC2 servers in different Availability Zones in Mumbai, shared PostgreSQL, server failure detection/failover, and four-hour sessions. This is one region, not two countries. Database failover is Phase 2.

Website: https://zqz0qajvzc.execute-api.ap-south-1.amazonaws.com/

Dashboard: https://zqz0qajvzc.execute-api.ap-south-1.amazonaws.com/monitor

The existing Lambda website URL still works. The dashboard password remains in `.deploy/dashboard-access.txt`; do not put it in documentation or a URL.

## Request flow

```mermaid
flowchart TD
  Browser[Customer browser] --> Gateway[Public HTTPS API Gateway]
  Gateway --> Router[Lambda: static files and API routing]
  Router --> A[Docker app: Mumbai AZ a]
  Router --> B[Docker app: Mumbai AZ b]
  A --> DB[Shared private PostgreSQL]
  B --> DB
  Dashboard[Authenticated dashboard] --> Monitor[Monitoring API]
  Monitor --> Controller[Lab controller]
  Clock[EventBridge: every minute] --> Controller
  Controller --> Session[Saved four-hour deadline]
  Controller --> A
  Controller --> B
  Controller --> DB
```

Static website and dashboard files are served by Lambda. Catalog, checkout and health requests run on the EC2 Docker apps. Private app port 3001 accepts traffic only from the router security group. PostgreSQL accepts app connections on its private network using IAM authentication and verified TLS. There is no SSH app access, public database, ALB, CloudFront distribution, or AWS Kubernetes cluster.

## Resources

| Resource | Identifier |
| --- | --- |
| Region / account | ap-south-1 / 509466247363 |
| AZ a app | i-04f83bc29838d15c3, 10.42.11.10 |
| AZ b app | i-05a21659039b1fd6a, 10.42.12.10 |
| Instance size | t3.small, encrypted 20 GB root disk each |
| Docker image | resilio-cloud:1.0.0, Linux AMD64 |
| Public HTTP API | zqz0qajvzc |
| Router | resilio-demo-api |
| Monitoring API | resilio-monitor-api |
| Controller | resilio-lab-controller; IAM invocation only |
| Deadline table | resilio-phase1-control-sessions |
| Watchdog schedule | resilio-phase1-watchdog; every minute |
| Shared RDS | resilio-demo-postgres; single db.t4g.micro |

The app subnets use an internet gateway for image/package downloads, avoiding a NAT gateway. Their temporary public IPv4 addresses change across stops; routing uses the fixed private addresses. Database subnets retain their isolated routes. The two replacement bootstrap instances were terminated after proving they contained only disposable OS disks and had never started the app.

## Use and shutdown

1. Open the dashboard and choose **Start 4-hour session**. PostgreSQL starts first, then the app servers. Startup can take several minutes.
2. The saved deadline is four hours after Start, including startup time. Repeated Start requests do not extend it.
3. With both servers healthy, choose **Simulate this server failing** on one server. The controller stops that EC2 instance. Requests fail over to the other server; the watchdog restores the stopped instance after two minutes plus normal startup time.
4. **Stop now** ends the session early. At the deadline, the watchdog does the same automatically, even with the browser and laptop closed. It stops both EC2 instances, then stops RDS. It retries incomplete shutdowns every minute.
5. The dashboard and static storefront shell stay available while the lab is off; catalog and checkout are unavailable until the app and database start again. The AWS graph says Scheduled off rather than presenting this as an unexpected outage. General service alarms can still reflect the off period.

In **Nodes & traffic**, enter a positive whole number in either Availability Zone card and choose **Add traffic** during a running session. The browser submits bounded batches of 20 or fewer read-only catalog requests (four in parallel), showing progress, served counts by actual zone, failures and rerouted requests. **Stop traffic** ends the run after its current batch. If the preferred server becomes unavailable, subsequent requests use the healthy zone. A failed server rejoins routing after a successful health check, and the existing fault simulation can run during a traffic test. The live request count aggregates the router's last 60 seconds of application request events, refreshed every ten seconds. If log access or delivery fails, the dashboard falls back to five-minute CloudWatch metrics with an explicit delay label. The browser render chart continues to report successful storefront navigation through catalog rendering, visible image decoding and browser paint.

RDS normally restarts itself after seven stopped days; the watchdog enforces the off state again. Storage, backups and supporting service requests can still incur charges. Stop is not delete. This controller is a cost guard rather than an account-wide spending limit.

## Failure coverage and limits

- GET/HEAD requests retry the other server after a network error or server error. Checkout retries only with a valid idempotency key, preventing duplicate orders in the shared database.
- The dashboard probes the real app and database connection, shows server state, app response time and app memory, and refreshes every ten seconds while visible. CloudWatch charts are separate and can lag.
- Docker restarts a crashed app process. The watchdog restarts stopped EC2 instances during an active session, except during the bounded failure demonstration.
- A slow or unreachable server is detected and requests can fail over. The controller does not replace terminated instances or recreate lost disks, and does not automatically repair every type of hung process. This is not an Auto Scaling Group.
- The shared database can still take down both application copies. Its memory warning remains visible; no capacity upgrade or database-failure simulation was included.
- Local Kubernetes reporting and the laptop cluster are paused. The dashboard displays the real AWS servers.

## Deployment and evidence

CloudFormation rejected delegated deployment credentials. The intended resources were instead created using direct AWS API calls and separate narrow app/controller roles. The empty rolled-back stack record was removed after verifying that it had no physical resource IDs. Live inventory is stored privately at `s3://resilio-store-sitebucket-fsonys1m3qsm/deploy/phase1-inventory.json` and copied to `.deploy/phase1-inventory.json`. Do not deploy the reference templates over the live names or assume deleting the original stack removes the new resources.

`infra/phase1-control.json` and `infra/phase1-servers.json` are generated reference definitions. `infra/aws-stack.json` and `infra/monitor-stack.json` record equivalent original-stack changes, but those live changes were also applied through direct AWS APIs. Reconcile drift before a future stack update.

Verification records live under `.deploy/`: `phase1-live-validation.json` covers authenticated controls, both AZs, real stop/failover and automatic recovery; `phase1-shutdown-validation.json` records a deliberately shortened deadline and subsequent restart. The exact four-hour duration is also checked by unit tests. The test did not wait four real hours.

The frontend build, 15 Node tests and 14 controller/monitoring tests passed. `scripts/verify-cloud-phase1.mjs` performs a disruptive live failure demonstration and should only be rerun during an agreed lab session. `scripts/smoke.mjs` creates a clearly marked fake order to check catalog, pricing, persistence and idempotent retries.

The previously delivered client Docker ZIP predates the cloud dashboard controls. This cloud deployment does not silently change that portable delivery artifact. The current Word issue log is maintained separately in `output/documents/Resilio_Issue_Log.docx`.
