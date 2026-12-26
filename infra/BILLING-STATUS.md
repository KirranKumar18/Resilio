# AWS billing feature: deployment paused

21 December 2026: the user explicitly chose **Keep billing deployment paused** after being asked to approve the billing permissions. Do not resume cloud deployment or request those permissions again unless the user changes this decision.

## Prepared and checked

- `infra/billing-collector.py`: month-to-date, account-filtered Cost Explorer query grouped by service and record type. It uses decimal arithmetic, paginates results, and separates charges from credits/refunds and net reported cost.
- Free Tier account state supplies remaining credits and the account-plan expiration date. Credit and cost data can update at different times.
- Intended daily schedule: 00:15 UTC. Durable saved-report deduplication and a conditional S3 lease prevent repeated queries from cold starts or concurrent events. A dashboard refresh reads the saved report only.
- `src/monitoring/Billing.tsx`: cards, daily chart, service table, timestamps, explicit account-wide scope, missing-data states and old-report warnings. Only the cloud dashboard would show this section.
- `infra/monitor-api.py`: password-protected GET `/api/billing` reads one fixed private S3 report. It cannot trigger a paid collection or select another account.
- `scripts/package-billing.py`: builds the collector and monitor archives and matching reference templates.
- Frontend production build and 24 Python backend tests passed. No live billing endpoint or scheduled collector was deployed.

## Verified AWS observations

The connected account is 509466247363. A read-only Cost Explorer query for the current month and a Free Tier account-plan read both succeeded through the AWS connector. Newly launched EC2 servers were not yet in the reported line items. The UI therefore distinguishes delayed reported costs from live server activity and never presents absent cost data as a confirmed zero bill.

Billing covers the entire connected account and every region, including resources unrelated to Resilio. Project-only cost allocation was not enabled. Amounts use the currency returned by AWS; no exchange-rate conversion or forecast was introduced.

## Approval block and exact cloud status

Automatic approval review rejected the proposed creation of `resilio-billing-collector` IAM role, its costs/credits/S3/log permissions, the existing monitor role's read access to the saved billing report, and initial report objects. The rejected call executed no AWS APIs. The user then declined these permissions by choosing to pause deployment.

No billing IAM role, Lambda collector, schedule, report, lock object, or monitor-reader permission was created. No live Lambda code or dashboard was updated for billing. Existing cloud dashboard credentials were preserved.

Before that block, the prepared archives were uploaded to the existing private deployment bucket as `deploy/site-api.zip`, `deploy/monitor-api.zip` and `deploy/billing-collector.zip`. These are staged artifacts, not deployed features. **Do not blindly update a live Lambda from these keys while billing remains paused.** The local reference templates include the pending changes and also must not be treated as live configuration.

Later dashboard-only releases use `VITE_ENABLE_BILLING=false` and `scripts/package-dashboard-update.py`, which builds separate archives under `dashboard-update-*` and omits the billing endpoint. Build with `VITE_ENABLE_BILLING=true` only when the user resumes billing deployment.

## If the user later authorizes deployment

Review the pending permissions and code at that time. The intended collector role has only `ce:GetCostAndUsage`, `freetier:GetAccountPlanState`, read/write access to exactly `monitoring/billing.json` and `monitoring/billing-lock.json` in the existing private bucket, and its own log-stream writes. The monitor needs only read access to the report. Neither role can make payments or change billing settings.

Seed the report with unavailable amounts and the expired lease with a conditional write before first collection; exact-object S3 read permission alone may return AccessDenied for absent keys. Never overwrite an existing good report during setup. The collector has no public Function URL and requires no reserved Lambda concurrency.

Deploy the collector and schedule, invoke an initial collection, verify exact totals against AWS, and test that duplicate invocations and dashboard refreshes do not query Cost Explorer again. Then update the monitoring API and frontend and inspect the public dashboard with real data. Preserve the existing password. Update this status and the running Word issue log only after those checks.

AWS currently charges $0.01 per Cost Explorer API query page; one page per daily collection is ordinarily about $0.30 for a 30-day month, plus small storage/hosting requests. More pages cost more. This is not a spending cap.

Sources: [Cost Explorer pricing](https://aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing/), [billing data delay](https://docs.aws.amazon.com/cost-management/latest/userguide/ce-what-is.html), [Free Tier account-plan API](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_freetier_GetAccountPlanState.html).
