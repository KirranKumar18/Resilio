import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runDrill } from '../drills.mjs';
import { handler } from '../index.mjs';
import { routeCloud, backends } from '../cloud-router.mjs';

const catalog = JSON.parse(readFileSync(new URL('../../src/monitoring/scenarios.json', import.meta.url)));
for (const {id} of catalog) test('isolated replay in either direction · ' + id, async () => {
  const results = await Promise.all(['ap-south-1a','ap-south-1b'].map(zone => runDrill(id, zone)));
  for (const result of results) {
    assert.equal(result.simulated, true);
    assert.equal(result.passed, true, JSON.stringify(result.steps));
    assert.equal(result.steps.at(-1).stage, 'Verify');
  }
});
test('no external destination or public drill endpoint', async () => {
  await assert.rejects(runDrill('crash', 'us-east-1a'));
  await assert.rejects(runDrill('unknown', 'ap-south-1a'));
  const event = {__drill:true, scenario:'crash', zone:'ap-south-1b'};
  assert.ok((await handler(event)).passed);
  assert.equal((await handler({...event, httpMethod:'POST', path:'/api/drill'})).statusCode, 404);
});
test('malformed order keys cannot cause retries and duplicate zones are rejected', async () => {
  const node = {ip:'10.42.11.10',zone:'ap-south-1a'};
  assert.throws(() => backends(JSON.stringify([node,node])));
  let attempts = 0;
  const response = await routeCloud({httpMethod:'POST',path:'/api/orders',headers:{'idempotency-key':'-'.repeat(36)}},
    [node,{zone:'ap-south-1b'}],async () => {attempts++; throw new Error('timeout');},new Map());
  assert.equal(attempts,1);
  assert.equal(response.statusCode,503);
});
