// Continue a deliberately shortened-deadline cloud test, then start a fresh four-hour session.
// Run only after agreeing to stop/restart this lab. Does not shorten the deadline itself.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const token=(await readFile('.deploy/dashboard-access.txt','utf8')).trim();
const endpoint='https://eynztcfot72xze4gumx5c6azj40iufyi.lambda-url.ap-south-1.on.aws/api/lab';
const base='https://zqz0qajvzc.execute-api.ap-south-1.amazonaws.com';
const headers={authorization:`Bearer ${token}`,'content-type':'application/json'};
async function lab(action) {
  const r=await fetch(endpoint,{method:action?'POST':'GET',headers,body:action?JSON.stringify({action}):undefined,signal:AbortSignal.timeout(25000)});
  const body=await r.json();assert.equal(r.status,200,JSON.stringify(body));return body;
}
async function waitFor(predicate,description,maxMs) {
  const end=Date.now()+maxMs;let lastLog=0;
  while(Date.now()<end) {
    const state=await lab();
    if(predicate(state))return state;
    if(Date.now()-lastLog>45000) {console.log(`${description}: session ${state.status}; ${state.nodes.map(n=>`${n.zone} ${n.state}`).join(', ')}`);lastLog=Date.now();}
    await new Promise(resolve=>setTimeout(resolve,10000));
  }
  throw new Error(`Timed out: ${description}. Check AWS state; the saved watchdog remains active.`);
}
const checks=[];
const off=await waitFor(s=>s.status==='off','Waiting for full shutdown',1800000);
assert.equal(off.nodes.length,2);assert.ok(off.nodes.every(n=>n.state==='stopped'));
checks.push('Shortened deadline triggered the AWS watchdog; both EC2 servers and RDS reached the stopped state');
const home=await fetch(base,{signal:AbortSignal.timeout(25000)});assert.equal(home.status,200);
const html=await home.text();const asset=html.match(/src="([^"]+\.js)"/)[1];
const js=await(await fetch(base+asset)).text();assert.ok(js.includes('Cloud lab workspace'));assert.ok(js.includes('configured application copies healthy'));
assert.equal((await fetch(base+'/api/products',{signal:AbortSignal.timeout(20000)})).status,503);
checks.push('Static dashboard remains available while catalog correctly returns 503 during the off session');
await writeFile('.deploy/phase1-shutdown-validation.json',JSON.stringify({verifiedAt:new Date().toISOString(),checks,off,shortenedDeadlineForTest:true},null,2));
const start=await lab('start');assert.equal(start.status,'starting');assert.equal(start.deadline-start.startedAt,14400);
assert.equal((await lab('start')).deadline,start.deadline);
checks.push('Starting from off creates an exact four-hour session; repeated Start does not extend it');
console.log('Full shutdown passed. Restarting PostgreSQL and both EC2 app servers.');
const restored=await waitFor(s=>s.status==='running'&&s.nodes.length===2&&s.nodes.every(n=>n.healthy),'Waiting for healthy restart',1800000);
const products=await fetch(base+'/api/products',{signal:AbortSignal.timeout(20000)});assert.equal(products.status,200);assert.equal((await products.json()).products.length,8);
checks.push('Both real AZ app servers and the database recovered; public catalog works again');
await writeFile('.deploy/phase1-shutdown-validation.json',JSON.stringify({verifiedAt:new Date().toISOString(),checks,off,restored,shortenedDeadlineForTest:true},null,2));
console.log(JSON.stringify({checks,restored},null,2));
