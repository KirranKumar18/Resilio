import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const base = process.argv[2]?.replace(/\/$/, '');
if (!base || !(base.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base))) throw new Error('Pass an HTTPS website URL or a local test URL.');
const home = await fetch(base, { signal: AbortSignal.timeout(30000) });
assert.equal(home.status, 200);
assert.match(await home.text(), /<div id="root"><\/div>/);
const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(30000) });
assert.equal(health.status, 200);
assert.equal((await health.json()).database, 'connected');
const products = await (await fetch(`${base}/api/products`)).json();
assert.equal(products.products.length, 8);
const product = products.products[0];
const image = await fetch(`${base}${product.image}`);
assert.equal(image.status, 200);
assert.match(image.headers.get('content-type'), /image\/jpeg/);

const order = { email: 'demo@example.com', fullName: 'Deployment Test', address: 'Demo Address',
  city: 'Demo City', postalCode: '00000', country: 'India', shippingMethod: 'standard',
  items: [{ productId: product.id, variantId: product.variants[0].id, quantity: 1, unitPrice: 0.01 }],
  total: 0.01 };
const key = randomUUID();
async function submit(input, requestKey = key) {
  const body = JSON.stringify(input);
  const response = await fetch(`${base}/api/orders`, { method: 'POST', body,
    headers: { 'content-type': 'application/json', 'idempotency-key': requestKey,
      'x-amz-content-sha256': createHash('sha256').update(body).digest('hex') },
    signal: AbortSignal.timeout(30000) });
  return { status: response.status, body: await response.json() };
}
const saved = await submit(order);
assert.equal(saved.status, 201, JSON.stringify(saved));
assert.equal(saved.body.subtotal, product.price);
assert.equal(saved.body.total, product.price + (product.price >= 120 ? 0 : 8));
const replay = await submit(order);
assert.equal(replay.status, 200);
assert.equal(replay.body.orderId, saved.body.orderId);
assert.equal((await submit({ ...order, city: 'Changed City' })).status, 409);
assert.equal((await submit({ ...order, items: [{ ...order.items[0], quantity: 0 }] }, randomUUID())).status, 400);
assert.equal((await submit({ ...order, items: [{ ...order.items[0], productId: 'missing' }] }, randomUUID())).status, 400);
assert.equal((await fetch(`${base}/api/orders/${saved.body.orderId}`)).status, 404);
const result = { website: base, checkedAt: new Date().toISOString(), products: products.products.length,
  savedDemoOrder: saved.body.orderId,
  checks: [base.startsWith('https://') ? 'HTTPS website' : 'local HTTP website', 'PostgreSQL health', 'database catalog', 'product image',
    'persisted demo order', 'server-calculated prices', 'duplicate retry', 'conflicting retry',
    'invalid quantity', 'unknown product', 'no public order lookup'] };
await writeFile(process.argv[3] || '.deploy/smoke.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
