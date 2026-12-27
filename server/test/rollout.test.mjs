import test from 'node:test';
import assert from 'node:assert/strict';
import { rollout } from '../../src/monitoring/rollout.ts';

for(const share of [10,20,30,40,50]) test('browser rollout target '+share,async()=>{
  const rows=[];
  const result=await rollout(share,async()=>'',(s,first)=>{if(first)rows.push([]);rows.at(-1).push(s)});
  assert.equal(result,'promoted');
  assert.deepEqual(rows.map(batch=>batch.at(-1).candidate),[...new Set([share/10,5,10])]);
  assert.ok(rows.every(batch=>batch.length===10));
});
test('stop candidate after first render failure and verify ten stable visits',async()=>{
  const visits=[];
  const result=await rollout(20,async version=>{
    visits.push(version);
    return version==='v2'?'missing button':'';
  },()=>{});
  assert.equal(result,'rollback');
  assert.deepEqual(visits,['v2',...Array(10).fill('v1')]);
});
test('a failed stable control aborts the test even during rollback',async()=>{
  for(const fail of ['both','v1']) {
    assert.equal(await rollout(30,async v=>fail==='both'||v===fail?'broken':'',()=>{}),'aborted');
  }
  await assert.rejects(rollout(99,async()=>'',()=>{}));
});
