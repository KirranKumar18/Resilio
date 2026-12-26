import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createOrder } from '../api';
import { CheckCircle2, Lock, X } from 'lucide-react';
import {
  EXPRESS_SHIPPING_COST,
  FREE_SHIPPING_THRESHOLD,
  STANDARD_SHIPPING_COST,
} from '../data/products';
import type { CartItem, OrderReceipt, Product, ShippingMethod } from '../types';
import { formatDate, formatPrice } from '../utils/format';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  products: Product[];
  onOrderComplete: () => void;
}

export function CheckoutModal({
  isOpen,
  onClose,
  items,
  products,
  onOrderComplete,
}: CheckoutModalProps) {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('United States');
  const [shippingMethod, setShippingMethod] = useState<ShippingMethod>('standard');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submission = useRef<{ body: string; key: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        handleClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  if (!isOpen) return null;

  const resolvedItems = items
    .map((item) => {
      const product = products.find((p) => p.id === item.productId);
      if (!product) return null;
      const variant =
        product.variants.find((v) => v.id === item.variantId) ?? product.variants[0];
      return { ...item, product, variant };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const subtotal = resolvedItems.reduce(
    (sum, item) => sum + item.product.price * item.quantity,
    0,
  );
  const qualifiesForFreeStandard = subtotal >= FREE_SHIPPING_THRESHOLD;
  const standardCost = qualifiesForFreeStandard ? 0 : STANDARD_SHIPPING_COST;
  const shippingCost =
    shippingMethod === 'express' ? EXPRESS_SHIPPING_COST : standardCost;
  const total = subtotal + shippingCost;

  function handleClose() {
    if (isSubmitting) return;
    if (receipt) {
      setReceipt(null);
    }
    setErrorMessage(null);
    onClose();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;
    if (!email.trim() || !email.includes('@')) {
      setErrorMessage('Enter a valid email address for order confirmation.');
      return;
    }
    if (!fullName.trim() || !address.trim() || !city.trim() || !postalCode.trim()) {
      setErrorMessage('Complete all required shipping address fields.');
      return;
    }

    setErrorMessage(null);
    const order = {
      email: email.trim(),
      fullName: fullName.trim(),
      address: address.trim(),
      city: city.trim(),
      postalCode: postalCode.trim(),
      country,
      shippingMethod,
      items: items.map(item => ({ productId: item.productId, variantId: item.variantId, quantity: item.quantity })),
    };
    const body = JSON.stringify(order);
    if (submission.current?.body !== body) submission.current = { body, key: crypto.randomUUID() };
    setIsSubmitting(true);
    try {
      const newReceipt = await createOrder(order, submission.current.key);
      setReceipt(newReceipt);
      submission.current = null;
      onOrderComplete();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not save your order. Please try again.');
    } finally { setIsSubmitting(false); }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-modal-title"
      onClick={handleClose}
    >
      <div
        className="relative max-h-[92vh] w-full max-w-4xl overflow-y-auto overscroll-contain rounded-sm border border-[#E6E5E0] bg-[#FAFAF8] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E6E5E0] bg-white px-6 py-4">
          <div className="flex items-center gap-2">
            <h2 id="checkout-modal-title" className="text-base font-medium text-[#141413]">
              {receipt ? 'Order Confirmed' : 'Checkout'}
            </h2>
            {!receipt && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#6B6A65]">
                <Lock aria-hidden="true" className="h-3 w-3" />
                Demo Storefront
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close checkout"
            className="flex h-8 w-8 items-center justify-center rounded-sm border border-transparent text-[#575652] hover:border-[#E6E5E0] hover:text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {receipt ? (
          <div className="mx-auto max-w-xl px-6 py-10">
            <div className="flex items-center gap-3 text-[#2F5E4E]">
              <CheckCircle2 aria-hidden="true" className="h-6 w-6" />
              <p className="font-mono text-xs uppercase tracking-[0.14em]">
                Order {receipt.orderId} · {formatDate(receipt.dateIso)}
              </p>
            </div>
            <h3 className="mt-3 text-2xl font-medium tracking-tight text-[#141413]">
              Thank you, {receipt.fullName}.
            </h3>
            <p className="mt-2 text-sm text-[#575652]">
              A confirmation summary for this simulated order has been prepared for{' '}
              <span className="font-medium text-[#141413]">{receipt.email}</span>. No payment was charged.
            </p>

            <div className="mt-6 rounded-sm border border-[#E6E5E0] bg-white p-5">
              <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#6B6A65]">
                Items
              </p>
              <ul className="mt-3 divide-y divide-[#E6E5E0] text-sm">
                {receipt.items.map((item, index) => (
                  <li key={`${item.productName}-${index}`} className="flex justify-between gap-4 py-2.5">
                    <div>
                      <p className="font-medium text-[#141413]">
                        {item.productName} × {item.quantity}
                      </p>
                      <p className="text-xs text-[#6B6A65]">{item.variantName}</p>
                    </div>
                    <span className="tabular-nums text-[#141413]">
                      {formatPrice(item.unitPrice * item.quantity)}
                    </span>
                  </li>
                ))}
              </ul>

              <dl className="mt-4 space-y-1.5 border-t border-[#E6E5E0] pt-4 text-xs">
                <div className="flex justify-between text-[#575652]">
                  <dt>Subtotal</dt>
                  <dd className="tabular-nums">{formatPrice(receipt.subtotal)}</dd>
                </div>
                <div className="flex justify-between text-[#575652]">
                  <dt>
                    Shipping ({receipt.shippingMethod === 'express' ? 'Express Air' : 'Standard Ground'})
                  </dt>
                  <dd className="tabular-nums">
                    {receipt.shippingCost === 0 ? 'Free' : formatPrice(receipt.shippingCost)}
                  </dd>
                </div>
                <div className="flex justify-between pt-2 text-sm font-medium text-[#141413]">
                  <dt>Total</dt>
                  <dd className="tabular-nums">{formatPrice(receipt.total)}</dd>
                </div>
              </dl>

              <div className="mt-5 border-t border-[#E6E5E0] pt-4 text-xs text-[#575652]">
                <p className="font-medium text-[#141413]">Shipping to</p>
                <p className="mt-1">
                  {receipt.address}, {receipt.city} {receipt.postalCode}, {receipt.country}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="mt-6 inline-flex h-10 w-full items-center justify-center rounded-sm bg-[#141413] px-5 text-sm font-medium text-[#FAFAF8] transition-colors hover:bg-[#2C2C2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
            >
              Return to Storefront
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="grid md:grid-cols-12">
            <div className="space-y-6 p-6 md:col-span-7 md:p-8">
              {errorMessage && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="rounded-sm border border-[#A34828]/40 bg-[#A34828]/8 px-3.5 py-2.5 text-xs text-[#8E391D]"
                >
                  {errorMessage}
                </div>
              )}

              <section aria-labelledby="checkout-contact-heading">
                <h3
                  id="checkout-contact-heading"
                  className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#6B6A65]"
                >
                  1. Contact
                </h3>
                <div className="mt-3">
                  <label htmlFor="checkout-email" className="block text-xs font-medium text-[#141413]">
                    Email address
                  </label>
                  <input
                    id="checkout-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com…"
                    className="mt-1.5 h-10 w-full rounded-sm border border-[#E6E5E0] bg-white px-3 text-sm text-[#141413] placeholder:text-[#8B8A84] focus-visible:border-[#141413] focus-visible:outline-none"
                  />
                </div>
              </section>

              <section aria-labelledby="checkout-shipping-heading">
                <h3
                  id="checkout-shipping-heading"
                  className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#6B6A65]"
                >
                  2. Shipping Address
                </h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor="checkout-name" className="block text-xs font-medium text-[#141413]">
                      Full name
                    </label>
                    <input
                      id="checkout-name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Mercer…"
                      className="mt-1.5 h-10 w-full rounded-sm border border-[#E6E5E0] bg-white px-3 text-sm text-[#141413] placeholder:text-[#8B8A84] focus-visible:border-[#141413] focus-visible:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="checkout-address" className="block text-xs font-medium text-[#141413]">
                      Street address
                    </label>
                    <input
                      id="checkout-address"
                      name="street-address"
                      type="text"
                      autoComplete="street-address"
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="410 Mercer Street, Apt 4B…"
                      className="mt-1.5 h-10 w-full rounded-sm border border-[#E6E5E0] bg-white px-3 text-sm text-[#141413] placeholder:text-[#8B8A84] focus-visible:border-[#141413] focus-visible:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="checkout-city" className="block text-xs font-medium text-[#141413]">
                      City
                    </label>
                    <input
                      id="checkout-city"
                      name="address-level2"
                      type="text"
                      autoComplete="address-level2"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Portland…"
                      className="mt-1.5 h-10 w-full rounded-sm border border-[#E6E5E0] bg-white px-3 text-sm text-[#141413] placeholder:text-[#8B8A84] focus-visible:border-[#141413] focus-visible:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="checkout-postal" className="block text-xs font-medium text-[#141413]">
                      Postal code
                    </label>
                    <input
                      id="checkout-postal"
                      name="postal-code"
                      type="text"
                      autoComplete="postal-code"
                      required
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value)}
                      placeholder="97204…"
                      className="mt-1.5 h-10 w-full rounded-sm border border-[#E6E5E0] bg-white px-3 text-sm text-[#141413] placeholder:text-[#8B8A84] focus-visible:border-[#141413] focus-visible:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="checkout-country" className="block text-xs font-medium text-[#141413]">
                      Country
                    </label>
                    <select
                      id="checkout-country"
                      name="country-name"
                      autoComplete="country-name"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-sm border border-[#E6E5E0] bg-white px-3 text-sm text-[#141413] focus-visible:border-[#141413] focus-visible:outline-none"
                    >
                      <option value="United States">United States</option>
                      <option value="Canada">Canada</option>
                      <option value="United Kingdom">United Kingdom</option>
                      <option value="Germany">Germany</option>
                      <option value="Japan">Japan</option>
                    </select>
                  </div>
                </div>
              </section>

              <section aria-labelledby="checkout-delivery-heading">
                <h3
                  id="checkout-delivery-heading"
                  className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#6B6A65]"
                >
                  3. Delivery Method
                </h3>
                <div className="mt-3 grid gap-2.5">
                  <label
                    className={`flex cursor-pointer items-center justify-between rounded-sm border px-3.5 py-3 text-sm transition-colors ${
                      shippingMethod === 'standard'
                        ? 'border-[#141413] bg-white'
                        : 'border-[#E6E5E0] bg-white/60 hover:border-[#B5B4AE]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="shippingMethod"
                        value="standard"
                        checked={shippingMethod === 'standard'}
                        onChange={() => setShippingMethod('standard')}
                        className="accent-[#141413]"
                      />
                      <span>
                        <span className="block font-medium text-[#141413]">Standard Ground</span>
                        <span className="block text-xs text-[#6B6A65]">3–5 business days</span>
                      </span>
                    </span>
                    <span className="font-medium text-[#141413] tabular-nums">
                      {standardCost === 0 ? 'Free' : formatPrice(standardCost)}
                    </span>
                  </label>

                  <label
                    className={`flex cursor-pointer items-center justify-between rounded-sm border px-3.5 py-3 text-sm transition-colors ${
                      shippingMethod === 'express'
                        ? 'border-[#141413] bg-white'
                        : 'border-[#E6E5E0] bg-white/60 hover:border-[#B5B4AE]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="shippingMethod"
                        value="express"
                        checked={shippingMethod === 'express'}
                        onChange={() => setShippingMethod('express')}
                        className="accent-[#141413]"
                      />
                      <span>
                        <span className="block font-medium text-[#141413]">Express Air</span>
                        <span className="block text-xs text-[#6B6A65]">1–2 business days</span>
                      </span>
                    </span>
                    <span className="font-medium text-[#141413] tabular-nums">
                      {formatPrice(EXPRESS_SHIPPING_COST)}
                    </span>
                  </label>
                </div>
              </section>
            </div>

            <aside className="flex flex-col justify-between border-t border-[#E6E5E0] bg-white p-6 md:col-span-5 md:border-l md:border-t-0 md:p-8">
              <div>
                <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#6B6A65]">
                  Order Summary
                </h3>
                <ul className="mt-4 divide-y divide-[#E6E5E0]">
                  {resolvedItems.map(({ product, variant, quantity }) => (
                    <li key={`${product.id}:${variant.id}`} className="flex items-center gap-3 py-3">
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-sm border border-[#E6E5E0] bg-[#F3F2EE]">
                        <img
                          src={product.image}
                          alt={product.name}
                          width={96}
                          height={96}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[#141413]">
                          {product.name}
                        </p>
                        <p className="truncate text-[11px] text-[#6B6A65]">
                          {variant.name} · Qty {quantity}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-medium text-[#141413] tabular-nums">
                        {formatPrice(product.price * quantity)}
                      </span>
                    </li>
                  ))}
                </ul>

                <dl className="mt-4 space-y-2 border-t border-[#E6E5E0] pt-4 text-xs">
                  <div className="flex justify-between text-[#575652]">
                    <dt>Subtotal</dt>
                    <dd className="tabular-nums">{formatPrice(subtotal)}</dd>
                  </div>
                  <div className="flex justify-between text-[#575652]">
                    <dt>Shipping</dt>
                    <dd className="tabular-nums">
                      {shippingCost === 0 ? 'Free' : formatPrice(shippingCost)}
                    </dd>
                  </div>
                  <div className="flex justify-between border-t border-[#E6E5E0] pt-3 text-sm font-medium text-[#141413]">
                    <dt>Total</dt>
                    <dd className="tabular-nums">{formatPrice(total)}</dd>
                  </div>
                </dl>
              </div>

              <div className="mt-6">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex h-11 w-full items-center justify-center rounded-sm bg-[#141413] px-5 text-sm font-medium text-[#FAFAF8] transition-colors hover:bg-[#2C2C2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-2"
                >
                  {isSubmitting ? 'Saving order…' : `Place Demo Order — ${formatPrice(total)}`}
                </button>
                <p className="mt-2.5 text-center text-[11px] text-[#6B6A65]">
                  Simulated checkout for preview purposes. No payment details required.
                </p>
              </div>
            </aside>
          </form>
        )}
      </div>
    </div>
  );
}
