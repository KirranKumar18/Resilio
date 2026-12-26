import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateOrder, priceOrder } from '../order.mjs';

const catalog = [{ id: 'pen', name: 'Pen', price: 68, variants: [{ id: 'black', name: 'Black' }] }];
const order = { email: 'demo@example.com', fullName: 'Demo User', address: 'Demo Street',
  city: 'Demo', postalCode: '12345', country: 'India', shippingMethod: 'standard',
  items: [{ productId: 'pen', variantId: 'black', quantity: 1 }] };

test('uses catalog prices and ignores a forged client total', () => {
  const valid = validateOrder({ ...order, total: 0.01, items: [{ ...order.items[0], unitPrice: 0.01 }] });
  assert.equal(priceOrder(valid, catalog).total, 76);
});
test('shipping threshold and express shipping use integer cents', () => {
  assert.equal(priceOrder({ ...order, items: [{ ...order.items[0], quantity: 2 }] }, catalog).total, 136);
  assert.equal(priceOrder({ ...order, shippingMethod: 'express' }, catalog).total, 86);
});
test('rejects invalid quantities, duplicate lines and unknown variants', () => {
  for (const quantity of [0, -1, 1.5, 21, '2']) {
    assert.throws(() => validateOrder({ ...order, items: [{ ...order.items[0], quantity }] }));
  }
  assert.throws(() => validateOrder({ ...order, items: [order.items[0], order.items[0]] }));
  assert.throws(() => priceOrder({ ...order, items: [{ ...order.items[0], variantId: 'fake' }] }, catalog));
});
test('rejects malformed contact details and empty carts', () => {
  assert.throws(() => validateOrder({ ...order, email: 'bad' }));
  assert.throws(() => validateOrder({ ...order, items: [] }));
});
