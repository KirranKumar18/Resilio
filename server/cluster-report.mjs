import { readCluster } from './cluster.mjs';
import { secret } from './secrets.mjs';
const snapshot = await readCluster();
if (!snapshot) throw new Error('Reporter must run inside Kubernetes.');
const response = await fetch(process.env.CLUSTER_REPORT_URL, { method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${secret('CLUSTER_REPORT_TOKEN')}` },
  body: JSON.stringify(snapshot), signal: AbortSignal.timeout(20000) });
if (!response.ok) throw new Error(`Cluster reporting failed: ${response.status}`);
console.log(`Reported ${snapshot.nodes.length} nodes and ${snapshot.pods.length} pods.`);
