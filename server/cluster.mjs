import { request } from 'node:https';
import { readFileSync } from 'node:fs';
const root = '/var/run/secrets/kubernetes.io/serviceaccount/';
function query(path) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: process.env.KUBERNETES_SERVICE_HOST, port: 443, path,
      ca: readFileSync(root + 'ca.crt'), headers: { Authorization: `Bearer ${readFileSync(root + 'token', 'utf8').trim()}` }, timeout: 5000 }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => { try { if (res.statusCode !== 200) throw new Error(`Kubernetes API ${res.statusCode}`); resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('Kubernetes API timed out')));
    req.on('error', reject); req.end();
  });
}
export function summarizeCluster(nodes, pods) {
  const readyNodes = new Set(nodes.items.filter(n => n.status.conditions.some(c => c.type === 'Ready' && c.status === 'True')).map(n => n.metadata.name));
  return { name: 'resilio', observedAt: new Date().toISOString(), source: 'kind',
    nodes: nodes.items.map(n => ({ name: n.metadata.name,
      role: Object.hasOwn(n.metadata.labels || {}, 'node-role.kubernetes.io/control-plane') ? 'control plane' : 'worker',
      ready: n.status.conditions.some(c => c.type === 'Ready' && c.status === 'True'),
      pressures: n.status.conditions.filter(c => c.type.endsWith('Pressure') && c.status === 'True').map(c => c.type),
      cpu: n.status.allocatable.cpu, memory: n.status.allocatable.memory,
      version: n.status.nodeInfo.kubeletVersion })),
    pods: pods.items.map(p => ({ name: p.metadata.name, node: p.spec.nodeName || 'Pending',
      phase: p.metadata.deletionTimestamp ? 'Terminating' : p.status.phase,
      ready: !p.metadata.deletionTimestamp && (p.status.phase === 'Succeeded' ||
        (readyNodes.has(p.spec.nodeName) && (p.status.conditions || []).some(c => c.type === 'Ready' && c.status === 'True'))),
      restarts: (p.status.containerStatuses || []).reduce((sum, c) => sum + c.restartCount, 0),
      component: p.metadata.labels?.component || 'app' })) };
}
export async function readCluster() {
  if (!process.env.KUBERNETES_SERVICE_HOST) return null;
  const ns = readFileSync(root + 'namespace', 'utf8').trim();
  const [nodes, pods] = await Promise.all([query('/api/v1/nodes'), query(`/api/v1/namespaces/${ns}/pods`)]);
  return summarizeCluster(nodes, pods);
}
