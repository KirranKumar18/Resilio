import { randomUUID } from 'node:crypto';
import { InputError, validateOrder, priceOrder } from './order.mjs';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function existingOrder(row, order) {
  if (JSON.stringify(canonical(row.request)) !== JSON.stringify(canonical(order))) {
    return { status: 409, body: { error: 'This order key was already used for a different order.' } };
  }
  return { status: 200, body: row.receipt };
}

export async function checkout(db, body, requestId) {
  // Only retry PostgreSQL's explicit abort signals. An unknown commit outcome
  // must be reconciled via the same request key, never a new order.
  for (let attempt = 0; ; attempt++) {
    try { return await placeOrder(db, body, requestId); }
    catch (error) {
      if (attempt >= 2 || !['40P01', '40001'].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 20 + Math.random() * 50 * 2 ** attempt));
    }
  }
}

async function placeOrder(db, body, requestId) {
  let parsed;
  try { parsed = JSON.parse(body); } catch { throw new InputError('Invalid JSON.'); }
  const order = validateOrder(parsed);
  if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new InputError('A valid idempotency key is required.');
  }
  const existing = await db.query('SELECT receipt, request FROM orders WHERE request_id = $1', [requestId]);
  if (existing.rowCount) return existingOrder(existing.rows[0], order);

  const catalog = await db.query('SELECT data FROM products WHERE id = ANY($1::text[])',
    [[...new Set(order.items.map(item => item.productId))]]);
  const totals = priceOrder(order, catalog.rows.map(row => row.data));
  const { items: cart, ...customer } = order;
  const receipt = { orderId: `RS-${randomUUID()}`, dateIso: new Date().toISOString(), ...customer, ...totals };
  const saved = await db.query(`INSERT INTO orders (id, request_id, request, receipt)
    VALUES ($1, $2, $3::jsonb, $4::jsonb) ON CONFLICT (request_id) DO NOTHING RETURNING receipt`,
    [receipt.orderId, requestId, JSON.stringify(order), JSON.stringify(receipt)]);
  if (saved.rowCount) return { status: 201, body: saved.rows[0].receipt };
  const duplicate = await db.query('SELECT request, receipt FROM orders WHERE request_id = $1', [requestId]);
  return existingOrder(duplicate.rows[0], order);
}
