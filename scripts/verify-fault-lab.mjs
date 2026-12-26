import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const monitor = 'https://eynztcfot72xze4gumx5c6azj40iufyi.lambda-url.ap-south-1.on.aws';
const token = (await readFile('.deploy/dashboard-access.txt','utf8')).trim();
const catalog = JSON.parse(await readFile('src/monitoring/scenarios.json','utf8'));

async function request(payload, authorized = true) {
  return fetch(monitor+'/api/lab', {method:payload ? 'POST' : 'GET',
    headers:{'content-type':'application/json', ...(authorized ? {authorization:'Bearer '+token} : {})},
    body:payload ? JSON.stringify(payload) : undefined, signal:AbortSignal.timeout(25000)});
}
async function status() {
  const response = await request();
  assert.equal(response.status,200);
  return response.json();
}
const initial = await status();
const demo = {action:'drill', scenario:'crash', zone:'ap-south-1a'};
assert.equal((await request(demo,false)).status,401);
assert.equal((await request({...demo,scenario:'unknown'})).status,400);
assert.equal((await request({...demo,zone:'outside-lab'})).status,400);
for (const [i, item] of catalog.entries()) {
  const zone = i % 2 ? 'ap-south-1b' : 'ap-south-1a';
  const response = await request({...demo,scenario:item.id,zone});
  assert.equal(response.status,200,item.id);
  const result = await response.json();
  assert.equal(result.scenario,item.id);
  assert.equal(result.zone,zone);
  assert.equal(result.simulated,true);
  assert.ok(result.passed && result.steps.every(step=>step.ok),item.id);
  assert.equal(result.steps.at(-1).stage,'Verify');
  console.log(item.id,'verified');
}
const final = await status();
assert.equal(final.status,initial.status);
assert.equal(final.deadline,initial.deadline);
assert.deepEqual(final.fault,initial.fault);
console.log(catalog.length,'isolated simulations verified. Session and fault controls unchanged.');
console.log('Lab',final.status,'Ready nodes',final.nodes.filter(n=>n.healthy).length,'SQL probe',final.watch?.sql?.connected);
