import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const [url, passwordFile, expectedSource, output = '.deploy/monitor-test.json'] = process.argv.slice(2);
const token = (await readFile(passwordFile, 'utf8')).trim();
assert.equal((await fetch(url)).status, 401);
assert.equal((await fetch(url, { headers: { authorization: 'Bearer incorrect' } })).status, 401);
const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
assert.equal(response.status, 200);
assert.equal(response.headers.get('cache-control'), 'no-store');
const data = await response.json();
assert.equal(data.source, expectedSource);
assert.ok(Number.isFinite(Date.parse(data.collectedAt)));
assert.equal(data.health.database, 'healthy');
assert.ok(data.metrics.some(m => m.id === 'memory' && m.value !== null));
assert.ok(!JSON.stringify(data).includes(token));
assert.ok(!JSON.stringify(data).includes('demo@example.com'));
const result = { source: data.source, collectedAt: data.collectedAt, health: data.health,
  metrics: data.metrics.map(m => ({ id: m.id, value: m.value })),
  alarms: data.alarms.map(a => ({ name: a.name, state: a.state })),
  checks: ['unauthenticated denied', 'wrong password denied', 'valid password accepted', 'real metrics returned', 'no-store caching', 'no credentials or customer details returned'] };
await writeFile(output, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
