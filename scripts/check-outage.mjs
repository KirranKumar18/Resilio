import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const token = (await readFile('.secrets/dashboard', 'utf8')).trim();
assert.equal((await fetch('http://localhost:3000/api/health')).status, 503);
assert.equal((await fetch('http://localhost:3000/monitor')).status, 200);
const response = await fetch('http://localhost:3000/api/monitoring', { headers: { authorization: `Bearer ${token}` } });
assert.equal(response.status, 200);
const data = await response.json();
assert.equal(data.health.database, 'unavailable');
assert.ok(data.alarms.some(a => a.state === 'ALARM'));
await writeFile('.deploy/outage-test.json', JSON.stringify({ databaseStopped: true, healthStatus: 503,
  dashboardAvailable: true, databaseFailureVisible: true, checkedAt: new Date().toISOString() }, null, 2));
console.log('Database outage correctly reported; dashboard remains available.');
