import { createRequire } from 'node:module';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const site='https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws';
const api='https://eynztcfot72xze4gumx5c6azj40iufyi.lambda-url.ap-south-1.on.aws/api/cloudtrail';
const { chromium }=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const token=(await readFile('.deploy/dashboard-access.txt','utf8')).trim();
assert.equal((await fetch(api)).status,401);
assert.equal((await fetch(api+'?region=other',{headers:{authorization:'Bearer '+token}})).status,400);
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try {
  const page=await browser.newPage({viewport:{width:1360,height:900}});
  page.setDefaultTimeout(45000);
  await page.goto(site+'/monitor/cloudtrail');
  await page.locator('#monitor-password').fill(token);
  const pending=page.waitForResponse(r=>r.url()===api && r.request().method()==='GET');
  await page.getByRole('button',{name:'Open dashboard'}).click();
  const response=await pending;
  assert.equal(response.status(),200);
  const data=await response.json();
  for (const row of data.events) {
    assert.deepEqual(Object.keys(row).sort(),['action','actor','failed','id','service','targets','time']);
    assert.ok(row.targets.length);
  }
  await page.locator('.audit-count').waitFor();
  assert.equal(await page.locator('.audit details').count(),data.events.length);
  console.log('Last day',data.events.length,'partial',data.partial,'services',[...new Set(data.events.map(e=>e.service))]);
  if (data.events.length) {
    await page.locator('.audit summary').first().click();
    await page.locator('.audit-detail').first().waitFor();
    await page.getByLabel('Search activity').fill(data.events[0].id);
    assert.equal(await page.locator('.audit details').count(),1);
    await page.getByLabel('Search activity').fill('');
  }
  await page.getByLabel('Service',{exact:true}).selectOption('ec2');
  assert.equal(await page.locator('.audit details').count(),data.events.filter(e=>e.service==='ec2').length);
  await page.getByLabel('Service',{exact:true}).selectOption('');
  await page.getByLabel('Errors only').check();
  assert.equal(await page.locator('.audit details').count(),data.events.filter(e=>e.failed).length);
  await page.getByLabel('Errors only').uncheck();
  await mkdir('output',{recursive:true});
  await page.screenshot({path:'output/cloudtrail.png'});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const yesterday=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata'}).format(Date.now()-86400000);
  const next=page.waitForResponse(r=>r.url()===api+'?day='+yesterday && r.request().method()==='GET');
  await page.getByLabel('Event date in India').fill(yesterday);
  const dated=await next;
  assert.equal(dated.status(),200);
  console.log('Dated lookup',yesterday,(await dated.json()).events.length,'events. Filters, auth and mobile checks passed.');
} finally {await browser.close();}
