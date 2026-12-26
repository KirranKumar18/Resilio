// Set PLAYWRIGHT_MODULE and CHROME_PATH when using an external browser runtime.
// Default mode intercepts all requests. --live explicitly enables the hosted checks.
import { createRequire } from 'node:module';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { runDrill } from '../server/drills.mjs';
import { experiment } from '../server/experiments.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const live = process.argv.includes('--live');
const site = live ? 'https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws' : 'https://local.test';
const path = site+'/monitor/fault-lab';
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try {
  await mkdir('output',{recursive:true});
  const page = await browser.newPage({viewport:{width:1360,height:900}});
  page.setDefaultTimeout(35000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  if (!live) await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if (url.origin===site) {
      if(url.pathname==='/api/products') return route.fulfill({json:{products:JSON.parse(await readFile('server/products.json','utf8'))}});
      if (url.pathname==='/' || url.pathname.startsWith('/monitor')) return route.fulfill({path:'dist/index.html'});
      if (!url.pathname.startsWith('/assets/') && !url.pathname.startsWith('/images/')) return route.abort();
      return route.fulfill({path:'dist'+url.pathname});
    }
    const headers={'access-control-allow-origin':site,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,POST,OPTIONS'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    let json={source:'aws',collectedAt:new Date().toISOString(),metrics:[],alarms:[],events:[],health:{website:'healthy',api:'healthy',database:'healthy'}};
    if(url.pathname==='/api/lab'){
      const data=req.postDataJSON();
      if(data.action==='drill') json=await runDrill(data.scenario,data.zone);
      else {
        assert.equal(data.mode,'demo');
        const record=await experiment({...data,traceId:crypto.randomUUID().replaceAll('-','')});
        json={...record,monitorMs:record.routerMs+5,controllerMs:record.routerMs+2};
      }
    }
    return route.fulfill({headers,json});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const click=name=>button(name).click();
  const open=name=>page.getByRole('link',{name,exact:true}).click();
  const snap=async name=>{
    await page.screenshot({path:'output/'+(live?'live-':'preview-')+name+'.png',fullPage:true});
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await page.setViewportSize({width:1360,height:900});
  };
  const finish=async expected=>{
    if(await page.locator('.exp-playback').count() && await button('Show all').isEnabled())await click('Show all');
    await page.locator('.exp-verdict').waitFor();
    assert.equal(await page.locator('.exp-verdict').innerText(),expected);
    console.log(expected);
  };
  await page.goto(path);
  await page.locator('#monitor-password').fill(live?(await readFile('.deploy/dashboard-access.txt','utf8')).trim():'demo');
  await click('Open dashboard');
  await open('Distributed tracing');
  if(live)await page.getByLabel('Data source').selectOption('live');
  await click('Trace request');
  await click('Pause');
  await click('Resume');
  await finish('Failover verified');
  assert.match(await page.locator('.exp-summary').innerText(),/ap-south-1b/);
  await snap('trace');
  await click('Play again');
  await page.locator('.exp-verdict').waitFor();
  await page.getByLabel('Inject a timeout').uncheck();
  await click('Trace request');
  await finish('Catalog verified');
  await open('Canary deployments');
  await click('Preview v1');
  await page.frameLocator('iframe').locator('[data-design=v1]').waitFor();
  await click('Preview v2');
  await page.frameLocator('iframe').locator('[data-design=v2]').waitFor();
  if(live)await page.getByLabel('Data source').selectOption('live');
  await page.getByRole('slider').press('ArrowRight');
  await page.getByLabel('Hide the v2 Shop button').check();
  await click('Run canary');
  await finish('Rollback verified');
  assert.match(await page.locator('.exp-log').innerText(),/30% v2/);
  await snap('canary');
  assert.match(await page.locator('.exp-log').innerText(),/Shop button hidden/);
  await page.getByLabel('Hide the v2 Shop button').uncheck();
  await click('Run canary');
  await finish('Candidate promoted in lab');
  assert.match(await page.locator('.exp-log').innerText(),/100% v2/);
  await snap('promoted');
  await click('Run canary');
  await click('Stop test');
  await finish('Deployment unverified');
  await open('Incident replay');
  await click('Record and replay');
  await finish('Recovery reproduced');
  await open('Failure scenarios');
  await click('Orders');
  await click('Lost order confirmation');
  await page.locator('.drill-settings select').selectOption('ap-south-1b');
  await click('Run simulation');
  await page.getByText('Simulation verified',{exact:true}).waitFor();
  await open('Incident replay');
  await page.reload();
  await click('Replay incident');
  await finish('Recovery reproduced');
  assert.match(await page.locator('.exp-playback').innerText(),/Lost order confirmation · ap-south-1b/);
  await snap('replay');
  // Verify the real storefront routes use the same catalog and preserve the bag.
  await page.goto(site+'/');
  await page.locator('[data-design=v1] #catalog article').first().waitFor();
  const catalog=()=>page.locator('#catalog article').allTextContents();
  const before=await catalog();
  const add=page.getByRole('button',{name:/Quick add/}).first();
  await add.focus();
  await add.press('Enter');
  await page.getByRole('button',{name:/Open shopping bag, 1 items/}).waitFor();
  await page.goto(site+'/?design=v2');
  await page.locator('[data-design=v2] #catalog article').first().waitFor();
  await page.getByRole('button',{name:/Open shopping bag, 1 items/}).waitFor();
  assert.deepEqual(await catalog(),before);
  await page.locator('#top img').evaluate(img=>img.decode());
  await page.screenshot({path:'output/'+(live?'live':'preview')+'-storefront-v2.png'});
  for(const width of [1280,768,390,320]) {
    await page.setViewportSize({width,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  console.log('Both storefront versions, identical catalog, shared cart and responsive layout verified');
  assert.deepEqual(errors,[]);
} finally {await browser.close();}
