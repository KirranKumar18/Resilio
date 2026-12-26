import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
const saved = JSON.parse(await readFile('.deploy/docker-smoke.json', 'utf8'));
assert.match(saved.savedDemoOrder, /^RS-[0-9a-f-]{36}$/);
const result = spawnSync('docker', ['compose', 'exec', '-T', 'db', 'psql', '-U', 'resilio_owner', '-d', 'resilio', '-At',
  '-c', `SELECT COUNT(*) FROM orders WHERE id='${saved.savedDemoOrder}'`], { encoding: 'utf8' });
assert.equal(result.status, 0, result.stderr);
assert.equal(result.stdout.trim(), '1');
const health = await fetch('http://localhost:3000/api/health');
assert.equal(health.status, 200);
await writeFile('.deploy/persistence-test.json', JSON.stringify({ databaseRecovered: true, originalOrderPreserved: saved.savedDemoOrder,
  checkedAt: new Date().toISOString() }, null, 2));
console.log('Database recovered; the original saved order is still present.');
