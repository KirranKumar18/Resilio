import { test } from 'node:test';
import assert from 'node:assert/strict';
import { experiment } from '../experiments.mjs';
import { handler } from '../index.mjs';

const input = {action:'trace',mode:'live',zone:'ap-south-1a',traceId:'a'.repeat(32),fault:false};
const nodes = ['ap-south-1a','ap-south-1b'].map(zone=>({zone}));
const items = [{id:'private-sample',price:20}];
const mock = {nodes, wait:async()=>{},read:async()=>items,count:async()=>1};

test('trace correlates a retry and verifies the separate database read',async()=>{
  const calls = [];
  const result = await experiment({...input,fault:true},{...mock,read:async(node,trace,id)=>{
    calls.push([node.zone,trace,id]);return items;
  }});
  assert.equal(result.passed,true);
  assert.equal(result.spans[0].injected,true);
  assert.deepEqual(calls,[[nodes[1].zone,input.traceId,result.spans[1].id]]);
  assert.equal(new Set(result.spans.map(s=>s.id)).size,3);
  assert.ok(!JSON.stringify(result).includes('private-sample'));
});
test('failed EC2 and SQL reads remain unverified and never expose raw errors',async()=>{
  const fail = async()=>{throw new Error('sensitive')};
  for (const overrides of [{read:fail},{count:fail},{count:async()=>22}]) {
    const result = await experiment(input,{...mock,...overrides});
    assert.equal(result.passed,false);
    assert.ok(!JSON.stringify(result).includes('sensitive'));
  }
});
test('demo calls never read live data',async()=>{
  let attempts=0;
  const spy=async()=>attempts++;
  for (const fault of [true,false]) {
    const result=await experiment({...input,mode:'demo',fault},{...mock,read:spy,count:spy});
    assert.equal(result.passed,true);
  }
  assert.equal(attempts,0);
});
test('reject unsupported input and HTTP attempts to invoke the private handler',async()=>{
  for (const bad of [{zone:'other'},{action:'stop'},{mode:'other'},{traceId:'forged'},{fault:'false'}])
    await assert.rejects(experiment({...input,...bad},mock));
  const res=await handler({...input,__experiment:true,httpMethod:'GET',path:'/api/experiment'});
  assert.equal(res.statusCode,404);
});
