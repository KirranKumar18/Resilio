# Resilio multi-node demo

**Paused from 21 December 2026.** The laptop's three kind containers were stopped, their data and manifests were retained, and AWS no longer receives or displays local cluster reports. Resume Kubernetes only after the website recovery work is ready. The reporter CronJob is suspended in `app.json` and the cloud monitoring endpoint rejects new reports until deliberately restored.

This local kind cluster has one control-plane node and two worker nodes. It uses Kubernetes 1.33.4 because the current Docker host uses cgroup v1. There are two application replicas, spread across healthy worker nodes for each deployment revision. PostgreSQL has one persistent-volume-backed replica pinned to `resilio-worker`; this database is not highly available.

All nodes are Docker containers on the same laptop. They are separate Kubernetes nodes, not independent physical servers. Turning off the laptop stops the whole cluster. Deleting the kind cluster also deletes its local database storage. Existing AWS and Docker Compose databases are separate and unchanged.

## Access

- Store: http://localhost:3003
- Local cluster dashboard: http://localhost:3003/monitor
- Local password: `.secrets/dashboard` in the workspace.
- Live dashboard: https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/monitor
- Live password: `.deploy/dashboard-access.txt` in the workspace.

The live dashboard keeps the existing AWS metrics and adds a clearly labeled local Kubernetes section. A CronJob on the control-plane node publishes node and pod status once a minute over HTTPS. It uses its own reporting token, separate from the dashboard password. Snapshots are stored privately in S3; no Kubernetes API port is exposed publicly. Reports older than three minutes are marked stale.

The reporter and app service account may read nodes and pods in the Resilio namespace. They cannot read secrets or modify workloads. The UI shows readiness, memory/disk/PID pressure, pod placement and restart counts. CPU and memory capacities are allocatable values, not live utilization measurements. Completed jobs are shown separately from ready running pods.

## Recreate on this workstation

Keep secrets, kubeconfig and reporting credentials outside source control. Commands below assume `node scripts/setup-client.mjs` has generated `.secrets`, and that the AWS reporting token already exists in `.deploy/cluster-report-token`.

```powershell
kind create cluster --config k8s/kind.yaml --kubeconfig .deploy/kubeconfig-resilio --wait 180s
docker build -t resilio-app:1.1.0 .
docker pull postgres:18-alpine
docker save --platform linux/amd64 -o .deploy/k8s-images-amd64.tar resilio-app:1.1.0 postgres:18-alpine
kind load image-archive .deploy/k8s-images-amd64.tar --name resilio
kubectl --kubeconfig .deploy/kubeconfig-resilio apply -f k8s/access.yaml
kubectl --kubeconfig .deploy/kubeconfig-resilio -n resilio create secret generic resilio-credentials --from-file=db_owner=.secrets/db_owner --from-file=db_app=.secrets/db_app --from-file=dashboard=.secrets/dashboard
kubectl --kubeconfig .deploy/kubeconfig-resilio -n resilio create secret generic resilio-report-token --from-file=token=.deploy/cluster-report-token
kubectl --kubeconfig .deploy/kubeconfig-resilio apply -f k8s/database.json
kubectl --kubeconfig .deploy/kubeconfig-resilio -n resilio rollout status deployment/postgres --timeout=120s
kubectl --kubeconfig .deploy/kubeconfig-resilio apply -f k8s/init.json
kubectl --kubeconfig .deploy/kubeconfig-resilio -n resilio wait --for=condition=complete job/resilio-init --timeout=120s
kubectl --kubeconfig .deploy/kubeconfig-resilio apply -f k8s/app.json
kubectl --kubeconfig .deploy/kubeconfig-resilio -n resilio rollout status deployment/resilio-api --timeout=120s
```

Always specify this kubeconfig, so commands cannot accidentally target another cluster.

## Inspect and test

```powershell
kubectl --kubeconfig .deploy/kubeconfig-resilio get nodes
kubectl --kubeconfig .deploy/kubeconfig-resilio -n resilio get pods -o wide
node scripts/check-cluster.mjs ready --local
node scripts/check-cluster.mjs ready
```

The database is on worker 1. To demonstrate an application-worker outage, stop only `resilio-worker2`, wait for Kubernetes to mark it NotReady, and restart it with `docker start resilio-worker2`. Detection and rescheduling take time; this setup does not promise uninterrupted requests during the detection window. Do not stop the database worker to demonstrate database failover: this demo has no replicated database.

The older Docker client ZIP remains the standalone Compose release. These Kubernetes manifests and reporting configuration are a separate deployment, with separate installation requirements.

## Dashboard fault demonstrations

Open http://localhost:3003/monitor and use the password from `.secrets/dashboard`. The deployment map includes Health detection demo controls. API errors return real HTTP 503 responses; slow mode adds eight seconds to API responses. The node option affects only the website copy on the chosen worker, failing its Kubernetes readiness check while leaving the physical node and PostgreSQL running. The other website copy can serve traffic after readiness detection.

Every fault expires on the server after two minutes, including after a pod restart or browser closure. Restore now clears the shared state immediately; readiness recovery can take about 15 seconds. Refresh the storefront to see its product-loading error. The monitoring API performs a real product API health probe with a two-second timeout. Its dashboard refreshes every five seconds while visible and auto-refresh is on. AWS cluster reports still arrive about once a minute.

Fault controls require dashboard authentication and JSON requests, and are enabled only by DEMO_FAULTS=true inside Kubernetes. They are disabled on AWS Lambda and in the standalone client Compose package. No Kubernetes mutation permissions or Docker socket are granted to the app. Run `node scripts/verify-demo.mjs` for the end-to-end fault, failover, and automatic recovery test; this changes only the local demonstration workload and restores its state afterward.
