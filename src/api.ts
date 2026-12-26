import type { CartItem, OrderReceipt, Product, ShippingMethod } from './types';

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'The store is temporarily unavailable.');
  return body as T;
}

export async function fetchProducts(signal: AbortSignal): Promise<Product[]> {
  const response = await fetch('/api/products', { signal });
  return (await readResponse<{ products: Product[] }>(response)).products;
}

export interface OrderInput {
  email: string;
  fullName: string;
  address: string;
  city: string;
  postalCode: string;
  country: string;
  shippingMethod: ShippingMethod;
  items: CartItem[];
}

export async function createOrder(input: OrderInput, requestId: string): Promise<OrderReceipt> {
  const body = JSON.stringify(input);
  // CloudFront's IAM-authenticated Lambda origin requires a payload digest for POST.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const payloadHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const response = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': requestId,
      'x-amz-content-sha256': payloadHash },
    body,
    signal: AbortSignal.timeout(25000),
  });
  return readResponse<OrderReceipt>(response);
}
