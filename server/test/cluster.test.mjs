import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeCluster } from '../cluster.mjs';
test('reports node readiness, pressure and container restart counts without credentials', () => {
  const nodes = { items: [{ metadata: { name: 'worker', labels: {} }, status: { allocatable: { cpu: '2', memory: '4Gi' },
    nodeInfo: { kubeletVersion: 'v1.33.4' }, conditions: [{ type: 'Ready', status: 'False' }, { type: 'MemoryPressure', status: 'True' }] } }] };
  const pods = { items: [{ metadata: { name: 'api', labels: { component: 'api' } }, spec: { nodeName: 'worker' },
    status: { phase: 'Running', containerStatuses: [{ ready: false, restartCount: 3 }] } }] };
  const result = summarizeCluster(nodes, pods);
  assert.equal(result.nodes[0].ready, false);
  assert.deepEqual(result.nodes[0].pressures, ['MemoryPressure']);
  assert.equal(result.pods[0].ready, false);
  assert.equal(result.pods[0].restarts, 3);
  assert.equal(result.nodes[0].role, 'worker');
});
