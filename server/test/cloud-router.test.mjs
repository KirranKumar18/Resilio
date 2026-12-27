import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backends, routeCloud, inspectNodes, generateZoneTraffic } from '../cloud-router.mjs';
const nodes = [{ ip: '10.42.11.10', zone: 'ap-south-1a' }, { ip: '10.42.12.10', zone: 'ap-south-1b' }];
const event = (method = 'GET', path = '/api/products') => ({ rawPath: path, requestContext: { http: { method } }, headers: {} });
test('load limits reject unsafe values and report the exact partial batch on failure', async () => {
  let active = 0, peak = 0;
  const send = async () => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve,5));
    active--;
    return {statusCode:429};
  };
  const run = limits => generateZoneTraffic(nodes[0].zone,5,nodes,send,[],new Map(),limits);
  for (const limits of [{concurrency:5},{concurrency:0},{rate:4},{rate:21}]) await assert.rejects(run(limits));
  const result = await run({concurrency:2,rate:10});
  assert.equal(peak,1);
  assert.equal(result.attempted,2);
  assert.equal(result.failed,2);
  assert.equal(result.durationsMs.length,2);
});
test('router stays off without configured cloud nodes and rejects arbitrary destinations', async () => {
  assert.deepEqual(backends(''), []);
  assert.throws(() => backends(JSON.stringify([{ ip: '169.254.169.254', zone: 'ap-south-1a' }, nodes[1]])));
  assert.equal(await routeCloud(event(), []), null);
  assert.equal(await routeCloud(event('GET', '/monitor'), nodes), null);
});
test('read traffic falls back to surviving server and returns its zone', async () => {
  let calls = 0;
  const r = await routeCloud(event(), nodes, async () => { if (++calls === 1) throw new Error('down'); return { statusCode: 200, headers: { 'x-resilio-zone': 'survivor' } }; }, new Map());
  assert.equal(calls, 2); assert.equal(r.statusCode, 200);
});
test('non-idempotent writes are not blindly retried', async () => {
  let calls = 0;
  const r = await routeCloud(event('POST', '/api/orders'), nodes, async () => { calls++; throw new Error('timeout after write'); }, new Map());
  assert.equal(calls, 1); assert.equal(r.statusCode, 503);
});
test('checkout retry retains the original idempotency key', async () => {
  let calls = 0; const e = event('POST', '/api/orders'); e.headers['idempotency-key'] = 'a3e3015d-2be0-4b5c-8f06-88dfc9305089'; e.body = '{"order":true}';
  const r = await routeCloud(e, nodes, async (n, p, m, b, h) => { assert.equal(h['idempotency-key'], e.headers['idempotency-key']); assert.equal(b, e.body); return { statusCode: ++calls === 1 ? 503 : 201 }; }, new Map());
  assert.equal(calls, 2); assert.equal(r.statusCode, 201);
});
test('node probes use real health results and mark unreachable nodes unhealthy', async () => {
  const r = await inspectNodes(nodes, async n => { if (n === nodes[1]) throw new Error('down'); return { statusCode: 200, body: Buffer.from(JSON.stringify({ database: 'connected', node: { instanceId: 'i-test', memoryMiB: 32 } })).toString('base64') }; });
  assert.equal(r[0].healthy, true); assert.equal(r[1].healthy, false); assert.equal(r[0].instanceId, 'i-test');
});
test('zone traffic fails over after an application failure and skips the unavailable zone', async () => {
  const tracker = new Map();
  const calls = [];
  const send = async (node, path, method) => {
    calls.push(node.zone); assert.equal(path, '/api/products'); assert.equal(method, 'GET');
    return { statusCode: node === nodes[1] ? 503 : 200 };
  };
  const result = await generateZoneTraffic('ap-south-1b', 12, nodes, send, [], tracker);
  assert.equal(result.successful, 12); assert.equal(result.failed, 0);
  assert.equal(result.rerouted, 12); assert.equal(result.servedByZone['ap-south-1a'], 12);
  assert.equal(calls.filter(zone => zone === 'ap-south-1b').length, 4);
  calls.length = 0;
  const next = await generateZoneTraffic('ap-south-1b', 5, nodes, send, [], tracker);
  assert.equal(next.rerouted, 5); assert.deepEqual(calls, Array(5).fill('ap-south-1a'));
  await assert.rejects(generateZoneTraffic('invalid', 5, nodes));
  await assert.rejects(generateZoneTraffic('ap-south-1b', 21, nodes));
});
test('a stopped zone is bypassed immediately and only re-enters after a successful health check', async () => {
  const calls = [];
  const send = async (node, path) => {
    calls.push([node.zone, path]);
    return { statusCode: 200, body: Buffer.from(JSON.stringify({ database: 'connected' })).toString('base64') };
  };
  const tracker = new Map([['ap-south-1a', 0]]);
  const down = await generateZoneTraffic('ap-south-1a', 1, nodes, send, ['ap-south-1a'], tracker);
  assert.equal(down.servedByZone['ap-south-1b'], 1);
  assert.deepEqual(calls, [['ap-south-1b', '/api/products']]);
  calls.length = 0;
  const restored = await generateZoneTraffic('ap-south-1a', 1, nodes, send, [], tracker);
  assert.equal(restored.servedByZone['ap-south-1a'], 1);
  assert.deepEqual(calls, [['ap-south-1a', '/api/health'], ['ap-south-1a', '/api/products']]);
});
