# Database recovery

The dashboard page is `/monitor/database-recovery`. Server failure and traffic controls remain under `/monitor` → Nodes & traffic. Database recovery actions use the existing authenticated monitor API and lab controller. The watchdog advances a saved recovery exercise once per minute.

## Account limitations

The 22 December 2026 AWS console inspection confirmed the Free Plan and the existing Single-AZ `resilio-demo-postgres` instance. The user chose to keep the Free Plan. AWS excludes native Multi-AZ from its RDS Free Tier options. The dashboard enables the native failover button only if RDS reports an actual Multi-AZ deployment. An RDS PostgreSQL read replica can be located in another AZ in Mumbai, but RDS disallows creating it while the source uses RDS-managed master credentials in Secrets Manager, as this source does. No replica was created.

- [AWS Free Tier on RDS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Welcome.html#RDS_FreeTier)
- [RDS Secrets Manager limitations](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html#rds-secrets-manager-limitations)

## Point-in-time exercise

1. The controller verifies a running session, enabled backups and the dedicated test-marker table. A UUID identifies the single active exercise.
2. The router inserts a synthetic marker and records a time after its committed insertion. The controller waits for RDS's `LatestRestorableTime` to include that point.
3. The router deletes only that marker. The controller restores `resilio-pitr-test` to the earlier time in the other Mumbai zone using the source private VPC and security group, and tags it with the exercise UUID.
4. The router connects to the restored instance as `resilio_recovery_probe` and reads only the marker. It records the result and recovery duration.
5. The controller verifies restore ownership by its fixed identifier and tags, removes the temporary copy, and verifies its absence. The original database and its customer records retain their existing endpoint and configuration.

## Deployment and validation

`database-recovery-policies.json` defines the two approved permission additions. The controller has restore, describe, tag and cleanup access to the project-specific resources. The router can authenticate as the dedicated read-only PostgreSQL verification user; its wildcard database resource ID is necessary because every new restored instance has a different resource ID. Its hostname is restricted in code to the fixed test identifier. The native Multi-AZ reboot permission remains deferred.

Build with the existing monitor URL and `VITE_ENABLE_BILLING=false`, then use `scripts/package-dashboard-update.py`. The current release archives are uploaded to `deploy/database-recovery-v2-{site,monitor,controller}.zip` in the existing private deployment bucket. Apply the policies to the existing controller and router roles, deploy the matching archives, and invoke the router's IAM-only `__dbRecovery` setup action with owner credentials fetched directly from the source's managed secret without printing them. The schema setup is idempotent. Then run an actual authenticated `db-pitr` exercise and verify both the recovered marker and the temporary restore deletion.

The three recovery Lambda packages and both IAM policies were deployed through the signed-in AWS console on 22 December 2026. The live dashboard served the recovery page and started drill `d0c5886f-e6aa-4273-81e6-ef576b9abed1`.

The drill confirmed that the synthetic marker was absent from the source in `ap-south-1a`, read it from the private restore in `ap-south-1b`, and verified that `resilio-pitr-test` was removed. The restore request to marker verification took 37 minutes. The full drill including backup coverage and cleanup took about 47 minutes. The production frontend build and backend workflow tests also passed locally.

## Checkout drill

Choose **Restore and test checkout** on the Database Recovery page with a healthy lab session. After restoring and verifying the marker, the controller uses the storefront checkout code with a connection to the temporary copy. Checkout submits one synthetic order, reads it back, retries the same request, and checks that the test order is absent from the primary. The public storefront continues to use the primary during this drill.

An operator grants the router role temporary `rds-db:connect` permission as `resilio_app` for the specific restore's RDS resource ID. Confirm that the restore is private and that both the purpose and recovery ID tags match the active dashboard exercise. Use an expiring policy statement, then delete the temporary IAM policy after the drill. Each restore gets a new resource ID. The ordinary PITR drill only uses the existing read-only verification role.

The dashboard records the checkout receipt ID and the removal of the test database. A successful drill confirms that the checkout code can write to the recovered database. Switching all storefront traffic during a real outage remains a separate operation.

On 26 December 2026, the live dashboard started the checkout drill against an RDS restore in `ap-south-1b`. The recovered database contained the synthetic marker and exactly one test order. A repeated submission returned the same receipt, and the order was absent from the primary. The private restore and its temporary login were removed. The full dashboard drill took about 24 minutes, and the public storefront health check still reached the primary database.
