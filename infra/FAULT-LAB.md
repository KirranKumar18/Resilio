# Mumbai fault lab

Resilio uses the storefront to test distributed system failures. All deployed compute and data resources for the lab stay in Mumbai. The two [AWS Availability Zones](https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-availability-zones.html) share one Region. The regional isolation exercise models a failed route using these zone labels. A real Region outage could take down both nodes, the database, and the dashboard together.

## Run a demonstration

1. In **Fault lab**, select Servers, Network, Database or Orders. Choose a scenario and the starting zone, then press **Run simulation**. Inspect the observations and the final check. The ten most recent results stay in this browser tab until sign-out. The execution time includes accelerated steps. It cannot establish production recovery time or data loss.
2. In **Nodes & traffic**, review the latest watchdog check before testing live traffic. Set a rate from 1 to 20 requests per second, parallelism from 1 to 4 and a whole request count in the preferred zone. Start small. The client schedules batches, so effective throughput depends on latency and dashboard overhead. The router measures API latency for each attempt. The dashboard reports the nearest-rank 95th percentile of up to 1,000 recent attempts. Browser rendering has its own overview chart.
3. For a real EC2 stop, verify that both nodes are ready and that no database exercise is active. Select **Simulate this server failing** only in a session reserved for the test. Verify the alternate route with read-only traffic. Restore manually or wait for the two-minute hold and server startup. A fresh application check must succeed before the watchdog clears the drill.
4. For real point-in-time recovery, follow [Database recovery](DATABASE-RECOVERY.md). This path creates a temporary private RDS instance and can consume credits. The checkout verification is isolated. Keep the source as the only public writer.

## Interactive demos

- [Distributed tracing](https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/monitor/fault-lab#trace) follows a single authenticated test request. Switch from isolated data to live Mumbai reads during a healthy session. Simulate a timeout to skip the preferred EC2 route for this request only. The monitor generates a new trace ID and passes it through the controller and router. Look for the same ID in the three Lambda log groups. The router sends a traceparent header to EC2. The browser measures its round trip, and the three Lambda functions measure nested durations locally. The direct PostgreSQL count is a separate comparison. The EC2 image does not report internal SQL spans.
- [Canary deployments](https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/monitor/fault-lab#canary) renders two designs of the same React storefront inside the dashboard. Choose the first V2 share and run. Each stage routes up to ten browser visits with a deterministic split. Tests use either the sample catalog or one shared live catalog read. A missing Shop button triggers an immediate return to V1 and ten control renders. A broken V1 stops the test. The test frame cannot submit orders, change the bag or report storefront performance. The selected design opens as a real interactive storefront. Only the opt-in [V2 link](https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/?design=v2) changes the appearance. The public default remains V1. The demo controls lab traffic only, with no production routing changes.
- [Incident replay](https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/monitor/fault-lab#replay) re-executes a recorded simulation against the current drill code. It compares step order, details and pass/fail outcomes, ignoring timing variation. Record a crash directly if there is no history. The source stays in session storage for this tab. Live customer requests and AWS outages are excluded.

For browser checks, build the frontend with the monitoring endpoint configured, prepare the local catalog with `npm run prepare:api` and run `node scripts/verify-experiments.mjs` with Playwright and Chrome installed. Use `--live` during a healthy AWS session for read-only cloud checks. Set PLAYWRIGHT_MODULE and CHROME_PATH for external installations. The rollout tests use a Node runtime with native TypeScript type stripping.

## Coverage and limits

| Signal | Live response | Isolated exercise |
| --- | --- | --- |
| Connection refused, timeout, reset, 5xx, invalid catalog | Router tries the alternate server on reads or keyed checkout. Failed routes cool down for 10 seconds per warm router and need a readiness probe. | Simulated upstream responses run through the same dispatch function. |
| Both routes unavailable or HTTP 429 | Return an error without a retry storm. The router passes through throttling. | Count upstream calls and check that the next request stays bounded. |
| Missing or stopped EC2, slow probe, unstable restart | Watchdog checks node inventory and readiness every minute while running, restarts stopped instances outside the drill hold, and reports probes of at least 1.5 seconds. Missing instances require investigation. | Simulated premature readiness and failed probes. |
| SQL access, read-only writer, pressure, locks, slow queries, deadlocks | Watchdog probes RDS separately, checks 80% connection use, waits over 2 seconds, queries over 3 seconds and changes in the deadlock counter. Unhealthy SQL or stale watchdog readings block further test batches. | Synthetic PostgreSQL errors exercise retry limits, storage and connection failures. |
| Unexpected RDS stop or missing backup | Request a start for the same stopped primary when over 10 minutes remain. Alert on disabled backups or a restore point older than 20 minutes after warm-up. | Writer changes and stale copies use in-memory records only. |
| Duplicate checkout, response loss, two writers | Continue to use one real database and request IDs. The live router only retries keyed orders. | Check one receipt per key, reject changed requests, fence stale writers, reconcile a missing record and drain a synthetic queue. |

Watchdog findings live in the versioned session record with up to 20 cleared findings. The interval shows elapsed time between observations. A brief event between checks can be missed. PostgreSQL activity visibility depends on the application role. No automatic session termination, disk resize, cross-region failover, or replica promotion occurs. CloudWatch alarms for CPU, free memory, storage and API errors remain separate.

The 26 December release updated the dashboard/router, monitor and controller Lambda packages. The EC2 Docker images were left unchanged. The bounded PostgreSQL abort retries run in the packaged checkout code and simulations. Roll out a reviewed new image before relying on these retries inside the EC2 applications. Before enabling customer order buffering, implement a durable encrypted queue, authenticated pending receipts, replay and dead-letter handling, and persistent writer fencing.

## Verify changes

Run `npm ci`, `npm ci --prefix server`, `npm run test:api`, `python -m unittest discover -s infra` and `npm run build`. With an authorized local dashboard session credential, `node scripts/verify-fault-lab.mjs` checks the deployed allowlist and all 21 isolated scenarios. This consumes Lambda requests and leaves the session controls unchanged.

Package only with `VITE_ENABLE_BILLING=false`, the deployed monitoring URL and `scripts/package-dashboard-update.py` after the frontend build completes. Verify checksums and the current Lambda revisions before publishing. Keep the last known good packages for rollback. See [billing deployment status](BILLING-STATUS.md).
