import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const mode = process.argv[2] || 'ready';
const local = process.argv.includes('--local');
const token = (await readFile(local ? '.secrets/dashboard' : '.deploy/dashboard-access.txt', 'utf8')).trim();
const base = local ? 'http://localhost:3003' : 'https://eynztcfot72xze4gumx5c6azj40iufyi.lambda-url.ap-south-1.on.aws';
const deadline = Date.now() + 110000;
let cluster;
while (Date.now() < deadline) {
  const r = await fetch(base + '/api/monitoring', { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
  assert.equal(r.status, 200);
  cluster = (await r.json()).cluster;
  const node = cluster?.nodes?.find(n => n.name === 'resilio-worker2');
  if (cluster?.nodes?.length === 3 && !cluster.stale &&
      (mode === 'down' ? node?.ready === false : cluster.nodes.every(n => n.ready))) break;
  await new Promise(resolve => setTimeout(resolve, 3000));
}
assert.equal(cluster?.nodes?.length, 3, 'Three actual nodes must be reported');
assert.equal(cluster.stale, local ? undefined : false);
if (mode === 'down') assert.equal(cluster.nodes.find(n => n.name === 'resilio-worker2').ready, false);
else assert.ok(cluster.nodes.every(n => n.ready));
assert.equal((await fetch('http://localhost:3003/api/health', { signal: AbortSignal.timeout(15000) })).status, 200);
await writeFile(`.deploy/cluster-${local ? 'local' : 'aws'}-${mode}.json`, JSON.stringify(cluster, null, 2));
console.log(JSON.stringify({ source: local ? 'local' : 'live dashboard', nodes: cluster.nodes.map(n => ({ name: n.name, ready: n.ready })), pods: cluster.pods.length, websiteHealthy: true }, null, 2));
