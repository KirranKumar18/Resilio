import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const token = (await readFile('.secrets/dashboard', 'utf8')).trim();
const base = 'http://127.0.0.1:3003';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const control = async (mode, node) => {
  const r = await fetch(base + '/api/demo', { method: 'POST', headers, body: JSON.stringify({ mode, node }), signal: AbortSignal.timeout(10000) });
  assert.equal(r.status, 200); return r.json();
};
const monitor = async () => {
  const r = await fetch(base + '/api/monitoring', { headers, signal: AbortSignal.timeout(20000) });
  assert.equal(r.status, 200); return r.json();
};
const checks = [];
try {
  assert.equal((await fetch(base + '/api/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"mode":"error"}' })).status, 401);
  assert.equal((await fetch(base + '/api/demo', { method: 'POST', headers, body: '{"mode":"node","node":"unknown"}' })).status, 400);
  checks.push('Unauthorized requests and invalid targets rejected');
  await control('error');
  assert.equal((await fetch(base + '/api/products')).status, 503);
  let data = await monitor();
  assert.equal(data.health.website, 'unavailable'); assert.ok(data.alarms.some(a => a.name === 'Website probe'));
  checks.push('Real API 503 detected by health probe while dashboard remains accessible');
  await control('reset'); assert.equal((await fetch(base + '/api/products')).status, 200);
  await control('slow');
  const start = Date.now(); assert.equal((await fetch(base + '/api/products', { signal: AbortSignal.timeout(15000) })).status, 200);
  assert.ok(Date.now() - start >= 7500);
  data = await monitor(); assert.equal(data.health.website, 'unavailable');
  checks.push('Eight-second response delay and health-check timeout detected');
  await control('reset');
  const node = data.cluster.nodes.find(n => n.role === 'worker').name;
  await control('node', node);
  const deadline = Date.now() + 45000;
  do {
    data = await monitor();
    if (data.cluster.pods.some(p => p.node === node && p.component === 'api' && !p.ready && p.phase === 'Running')) break;
    await new Promise(r => setTimeout(r, 3000));
  } while (Date.now() < deadline);
  assert.ok(data.cluster.pods.some(p => p.node === node && p.component === 'api' && !p.ready && p.phase === 'Running'));
  assert.ok(data.alarms.some(a => a.name === `Website copy on ${node}`));
  assert.equal((await fetch(base + '/api/products', { signal: AbortSignal.timeout(15000) })).status, 200);
  checks.push('Selected website copy fails real Kubernetes readiness; surviving copy serves products');
  console.log('Fault detection passed. Waiting for server-side automatic recovery without reset.');
  const expiry = Date.parse(data.demo.active.expiresAt);
  while (Date.now() < expiry + 16000) await new Promise(r => setTimeout(r, Math.min(5000, expiry + 16000 - Date.now())));
  data = await monitor();
  assert.equal(data.demo.active, null);
  assert.equal(data.health.website, 'healthy');
  assert.equal(data.cluster.pods.filter(p => p.component === 'api' && p.phase === 'Running' && p.ready).length, 2);
  checks.push('Two-minute server-side expiry restores both ready copies without a browser timer');
  await writeFile('.deploy/demo-validation.json', JSON.stringify({ verifiedAt: new Date().toISOString(), checks, finalHealth: data.health }, null, 2));
  console.log(JSON.stringify({ checks, finalHealth: data.health }, null, 2));
} finally { await control('reset'); }
