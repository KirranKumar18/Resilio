import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const token = (await readFile('.deploy/dashboard-access.txt', 'utf8')).trim();
for (const base of ['http://localhost:3000', 'https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws']) {
  assert.equal((await fetch(base + '/api/health')).status, 200);
  const page = await fetch(base + '/monitor');
  assert.equal(page.status, 200);
  const html = await page.text();
  const script = html.match(/src="([^"]+\.js)"/)[1];
  const js = await (await fetch(base + script)).text();
  assert.ok(js.includes('Resilio | Monitoring'));
  assert.ok(!js.includes('CloudOps'));
  assert.ok(!js.includes(token));
  assert.equal(js.includes('eynztcfot72xze4gumx5c6azj40iufyi'), base.startsWith('https:'));
  console.log(`${base}: healthy, final dashboard bundle verified, no embedded password.`);
}
