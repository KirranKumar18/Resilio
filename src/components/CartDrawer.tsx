import { useEffect } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { FREE_SHIPPING_THRESHOLD } from '../data/products';
import type { CartItem, Product } from '../types';
import { formatPrice } from '../utils/format';

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  products: Product[];
  onUpdateQuantity: (productId: string, variantId: string, delta: number) => void;
  onRemoveItem: (productId: string, variantId: string) => void;
  onCheckout: () => void;
}

export function CartDrawer({
  isOpen,
  onClose,
  items,
  products,
  onUpdateQuantity,
  onRemoveItem,
  onCheckout,
}: CartDrawerProps) {
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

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
  const totalCount = resolvedItems.reduce((sum, item) => sum + item.quantity, 0);
  const remainingForFreeShipping = Math.max(0, FREE_SHIPPING_THRESHOLD - subtotal);
  const progressPercent = Math.min(100, (subtotal / FREE_SHIPPING_THRESHOLD) * 100);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#141413]/40 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-drawer-title"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-[#E6E5E0] bg-[#FAFAF8] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E6E5E0] px-6 py-4">
          <div className="flex items-baseline gap-2">
            <h2 id="cart-drawer-title" className="text-base font-medium text-[#141413]">
              Your Bag
            </h2>
            <span className="text-xs text-[#6B6A65] tabular-nums">
              ({totalCount} {totalCount === 1 ? 'item' : 'items'})
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shopping bag"
            className="flex h-8 w-8 items-center justify-center rounded-sm border border-transparent text-[#575652] transition-colors hover:border-[#E6E5E0] hover:text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-[#E6E5E0] bg-white px-6 py-3">
          <p className="text-xs text-[#575652] tabular-nums">
            {remainingForFreeShipping > 0 ? (
              <>
                Add <span className="font-medium text-[#141413]">{formatPrice(remainingForFreeShipping)}</span> more for complimentary US shipping.
              </>
            ) : (
              <span className="font-medium text-[#2F5E4E]">
                Complimentary US shipping unlocked.
              </span>
            )}
          </p>
          <div className="mt-2 h-[2px] w-full overflow-hidden bg-[#E6E5E0]">
            <div
              className="h-full bg-[#141413] transition-[width] duration-300 ease-out"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-4">
          {resolvedItems.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <p className="text-sm font-medium text-[#141413]">Your bag is empty</p>
              <p className="mt-1 max-w-xs text-xs text-[#6B6A65]">
                Explore desk tools, stoneware, and daily carry items to add them here.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-5 inline-flex h-9 items-center justify-center rounded-sm border border-[#141413] px-4 text-xs font-medium text-[#141413] transition-colors hover:bg-[#141413] hover:text-[#FAFAF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
              >
                Continue Browsing
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-[#E6E5E0]">
              {resolvedItems.map(({ product, variant, quantity }) => (
                <li
                  key={`${product.id}:${variant.id}`}
                  className="flex gap-4 py-4"
                >
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-sm border border-[#E6E5E0] bg-[#F3F2EE]">
                    <img
                      src={product.image}
                      alt={product.name}
                      width={160}
                      height={160}
                      className="h-full w-full object-cover"
                    />
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#141413]">
                          {product.name}
                        </p>
                        <p className="mt-0.5 text-xs text-[#6B6A65]">{variant.name}</p>
                      </div>
                      <span className="shrink-0 text-sm font-medium text-[#141413] tabular-nums">
                        {formatPrice(product.price * quantity)}
                      </span>
                    </div>

                    <div className="mt-3 flex items-center justify-between">
                      <div className="inline-flex h-7 items-center rounded-sm border border-[#E6E5E0] bg-white">
                        <button
                          type="button"
                          aria-label={`Decrease quantity of ${product.name}`}
                          onClick={() => onUpdateQuantity(product.id, variant.id, -1)}
                          className="flex h-full w-7 items-center justify-center text-[#575652] hover:text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
                        >
                          <Minus aria-hidden="true" className="h-3 w-3" />
                        </button>
                        <span className="w-7 text-center text-xs font-medium tabular-nums">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase quantity of ${product.name}`}
                          onClick={() => onUpdateQuantity(product.id, variant.id, 1)}
                          className="flex h-full w-7 items-center justify-center text-[#575652] hover:text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
                        >
                          <Plus aria-hidden="true" className="h-3 w-3" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => onRemoveItem(product.id, variant.id)}
                        className="text-xs text-[#6B6A65] underline-offset-4 hover:text-[#141413] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {resolvedItems.length > 0 && (
          <div className="border-t border-[#E6E5E0] bg-white px-6 py-5">
            <div className="flex items-center justify-between text-sm">
              <span className="text-[#575652]">Subtotal</span>
              <span className="font-medium text-[#141413] tabular-nums">
                {formatPrice(subtotal)}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#6B6A65]">
              Taxes and shipping options calculated at checkout.
            </p>
            <button
              type="button"
              onClick={onCheckout}
              className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-sm bg-[#141413] px-5 text-sm font-medium text-[#FAFAF8] transition-colors hover:bg-[#2C2C2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-2"
            >
              Proceed to Checkout — {formatPrice(subtotal)}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
