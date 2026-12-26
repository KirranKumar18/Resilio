export class InputError extends Error {}

export function validateOrder(input) {
  if (!input || typeof input !== 'object') throw new InputError('Invalid order.');
  const customer = {};
  for (const field of ['email', 'fullName', 'address', 'city', 'postalCode', 'country']) {
    if (typeof input[field] !== 'string' || !input[field].trim() || input[field].length > 250) {
      throw new InputError(`Enter a valid ${field}.`);
    }
    customer[field] = input[field].trim();
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) throw new InputError('Enter a valid email.');
  if (!['standard', 'express'].includes(input.shippingMethod)) throw new InputError('Invalid shipping method.');
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 40) {
    throw new InputError('An order must contain between 1 and 40 items.');
  }
  const seen = new Set();
  const items = input.items.map(item => {
    if (!item || typeof item.productId !== 'string' || typeof item.variantId !== 'string' ||
        item.productId.length > 100 || item.variantId.length > 100 ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      throw new InputError('Invalid product or quantity.');
    }
    const key = `${item.productId}:${item.variantId}`;
    if (seen.has(key)) throw new InputError('Duplicate cart item.');
    seen.add(key);
    return { productId: item.productId, variantId: item.variantId, quantity: item.quantity };
  });
  return { ...customer, shippingMethod: input.shippingMethod, items };
}

export function priceOrder(order, products) {
  const items = order.items.map(item => {
    const product = products.find(p => p.id === item.productId);
    const variant = product?.variants.find(v => v.id === item.variantId);
    if (!product || !variant) throw new InputError('A product or variant is unavailable. Refresh your cart.');
    return { productName: product.name, variantName: variant.name, quantity: item.quantity,
      unitPrice: product.price };
  });
  const subtotalCents = items.reduce((sum, i) => sum + Math.round(i.unitPrice * 100) * i.quantity, 0);
  const shippingCents = order.shippingMethod === 'express' ? 1800 : subtotalCents >= 12000 ? 0 : 800;
  return { items, subtotal: subtotalCents / 100, shippingCost: shippingCents / 100,
    total: (subtotalCents + shippingCents) / 100 };
}
