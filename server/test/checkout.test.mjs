import test from 'node:test';
import assert from 'node:assert/strict';
import { checkout } from '../checkout.mjs';

test('checkout writes only through the selected connection and repeats the receipt on retry', async () => {
  const product = { id: 'p1', name: 'Test item', price: 20, variants: [{ id: 'v1', name: 'Standard' }] };
  const records = new Map();
  const restored = {
    async query(sql, args) {
      if (sql.includes('FROM orders')) {
        const row = records.get(args[0]);
        return { rowCount: row ? 1 : 0, rows: row ? [row] : [] };
      }
      if (sql.includes('FROM products')) return { rows: [{ data: product }] };
      assert.match(sql, /INSERT INTO orders/);
      const [, key, request, receipt] = args;
      const row = { request: JSON.parse(request), receipt: JSON.parse(receipt) };
      records.set(key, row);
      return { rowCount: 1, rows: [row] };
    },
  };
  const key = 'a3e3015d-2be0-4b5c-8f06-88dfc9305089';
  const body = { email: 'test@example.invalid', fullName: 'Test User', address: 'Test street',
    city: 'Mumbai', postalCode: '400001', country: 'India', shippingMethod: 'standard',
    items: [{ productId: 'p1', variantId: 'v1', quantity: 1 }] };
  const created = await checkout(restored, JSON.stringify(body), key);
  const retry = await checkout(restored, JSON.stringify(body), key);
  const conflict = await checkout(restored, JSON.stringify({ ...body, shippingMethod: 'express' }), key);
  assert.equal(created.status, 201);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.orderId, created.body.orderId);
  assert.equal(conflict.status, 409);
  assert.equal(records.size, 1);
});
