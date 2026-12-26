import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const token = (await readFile('.deploy/dashboard-access.txt','utf8')).trim();
const api='https://eynztcfot72xze4gumx5c6azj40iufyi.lambda-url.ap-south-1.on.aws/api/lab';
const store='https://zqz0qajvzc.execute-api.ap-south-1.amazonaws.com';
const headers={authorization:`Bearer ${token}`,'content-type':'application/json'};
async function lab(action,instanceId) {
  const r=await fetch(api,{method:action?'POST':'GET',headers,body:action?JSON.stringify({action,instanceId}):undefined,signal:AbortSignal.timeout(25000)});
  const body=await r.json();assert.equal(r.status,200,JSON.stringify(body));return body;
}
async function products() {
  const r=await fetch(store+'/api/products',{signal:AbortSignal.timeout(18000)});
  const body=await r.json();assert.equal(r.status,200,JSON.stringify(body));assert.equal(body.products.length,8);return r.headers.get('x-resilio-zone');
}
const checks=[];let fault;
try {
  assert.equal((await fetch(api)).status,401);
  assert.equal((await fetch(api,{method:'POST',headers:{'content-type':'application/json'},body:'{"action":"stop"}'})).status,401);
  assert.equal((await fetch(api,{method:'POST',headers,body:'{"action":"tick"}'})).status,400);
  checks.push('Cloud controls require password and reject internal watchdog actions');
  const initial=await lab();assert.equal(initial.status,'running');assert.equal(initial.nodes.length,2);assert.ok(initial.nodes.every(n=>n.healthy));
  assert.deepEqual(new Set(initial.nodes.map(n=>n.zone)),new Set(['ap-south-1a','ap-south-1b']));
  assert.equal((await lab('start')).deadline,initial.deadline);
  checks.push('Two real servers are healthy in different Mumbai AZs; repeating Start does not extend deadline');
  const zones=new Set();for(let i=0;i<6;i++)zones.add(await products());assert.equal(zones.size,2);
  checks.push('Product API traffic reaches both EC2 servers through the public API Gateway');
  fault=initial.nodes[0];await lab('fault',fault.instanceId);
  let state=await lab();assert.ok(state.fault);const restoreAt=state.fault.restoreAt;
  const detectionDeadline=Date.now()+90000;
  while(Date.now()<detectionDeadline) {
    state=await lab();
    if(state.nodes.some(n=>n.instanceId===fault.instanceId && n.state==='stopped'))break;
    await new Promise(r=>setTimeout(r,4000));
  }
  assert.equal(state.nodes.find(n=>n.instanceId===fault.instanceId).state,'stopped');
  assert.equal(state.nodes.find(n=>n.instanceId===fault.instanceId).healthy,false);
  const survivor=state.nodes.find(n=>n.instanceId!==fault.instanceId);assert.equal(survivor.healthy,true);
  for(let i=0;i<4;i++)assert.equal(await products(),survivor.zone);
  checks.push('Real EC2 stop detected; requests fail over to the surviving AZ');
  console.log('Live failover passed. Waiting for the AWS watchdog to restore the server automatically.');
  const recoveryDeadline=Date.now()+360000;
  while(Date.now()<recoveryDeadline) {
    state=await lab();
    if(!state.fault && state.nodes.every(n=>n.healthy))break;
    await new Promise(r=>setTimeout(r,5000));
  }
  assert.ok(Date.now()/1000>=restoreAt);assert.equal(state.fault,null);assert.ok(state.nodes.every(n=>n.healthy));
  checks.push('AWS watchdog automatically restarted the stopped server and both apps recovered');
  await writeFile('.deploy/phase1-live-validation.json',JSON.stringify({verifiedAt:new Date().toISOString(),checks,session:state},null,2));
  console.log(JSON.stringify({checks,session:state},null,2));fault=null;
} finally {if(fault)await lab('restore').catch(()=>{});}
