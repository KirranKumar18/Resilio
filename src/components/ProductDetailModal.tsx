import { useEffect, useState } from 'react';
import { Check, Minus, Plus, X } from 'lucide-react';
import type { Product } from '../types';
import { formatPrice } from '../utils/format';

interface ProductDetailModalProps {
  product: Product | null;
  initialVariantId: string | null;
  onClose: () => void;
  onAddToCart: (product: Product, variantId: string, quantity: number) => void;
}

export function ProductDetailModal({
  product,
  initialVariantId,
  onClose,
  onAddToCart,
}: ProductDetailModalProps) {
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [quantity, setQuantity] = useState(1);
  const [justAdded, setJustAdded] = useState(false);

  useEffect(() => {
    if (product) {
      setSelectedVariantId(initialVariantId || product.variants[0].id);
      setQuantity(1);
      setJustAdded(false);
    }
  }, [product, initialVariantId]);

  useEffect(() => {
    if (!product) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [product, onClose]);

  if (!product) return null;

  const selectedVariant =
    product.variants.find((v) => v.id === selectedVariantId) ?? product.variants[0];

  function handleAdd() {
    if (!product) return;
    onAddToCart(product, selectedVariant.id, quantity);
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1400);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-modal-title"
      onClick={onClose}
    >
      <div
        className="relative max-h-[90vh] w-full max-w-4xl overflow-y-auto overscroll-contain rounded-sm border border-[#E6E5E0] bg-[#FAFAF8] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close product details"
          className="absolute right-4 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-sm border border-[#E6E5E0] bg-[#FAFAF8] text-[#141413] transition-colors hover:border-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>

        <div className="grid md:grid-cols-12">
          <div className="bg-[#F3F2EE] p-6 md:col-span-6 md:p-8">
            <div className="aspect-square overflow-hidden rounded-sm">
              <img
                src={product.image}
                alt={product.name}
                width={800}
                height={800}
                className="h-full w-full object-cover"
              />
            </div>
            <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.12em] text-[#6B6A65]">
              SKU {product.sku} · {product.category}
            </p>
          </div>

          <div className="flex flex-col justify-between p-6 md:col-span-6 md:p-8">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#6B6A65]">
                {product.category}
              </p>
              <div className="mt-2 flex items-baseline justify-between gap-4 pr-8">
                <h2
                  id="product-modal-title"
                  className="text-xl font-medium tracking-tight text-[#141413] sm:text-2xl"
                >
                  {product.name}
                </h2>
                <span className="shrink-0 text-lg font-medium text-[#141413] tabular-nums">
                  {formatPrice(product.price)}
                </span>
              </div>

              <p className="mt-4 text-sm leading-relaxed text-[#575652]">
                {product.description}
              </p>

              <div className="mt-6">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#141413]">Finish</span>
                  <span className="text-[#6B6A65]">{selectedVariant.name}</span>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {product.variants.map((variant) => {
                    const isSelected = variant.id === selectedVariant.id;
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedVariantId(variant.id)}
                        className={`inline-flex h-9 items-center gap-2 rounded-sm border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] ${
                          isSelected
                            ? 'border-[#141413] bg-white text-[#141413]'
                            : 'border-[#E6E5E0] bg-transparent text-[#575652] hover:border-[#B5B4AE] hover:text-[#141413]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="h-3 w-3 rounded-full border border-black/15"
                          style={{ backgroundColor: variant.hex }}
                        />
                        <span>{variant.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-6 flex items-center gap-3">
                <div
                  className="inline-flex h-10 items-center rounded-sm border border-[#E6E5E0] bg-white"
                  role="group"
                  aria-label="Quantity"
                >
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="flex h-full w-9 items-center justify-center text-[#575652] hover:text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
                  >
                    <Minus aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-8 text-center text-sm font-medium tabular-nums">
                    {quantity}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    onClick={() => setQuantity((q) => Math.min(20, q + 1))}
                    className="flex h-full w-9 items-center justify-center text-[#575652] hover:text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
                  >
                    <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleAdd}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-sm bg-[#141413] px-5 text-sm font-medium text-[#FAFAF8] transition-colors hover:bg-[#2C2C2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FAFAF8]"
                >
                  {justAdded ? (
                    <>
                      <Check aria-hidden="true" className="h-4 w-4" />
                      <span>Added to Bag</span>
                    </>
                  ) : (
                    <span>Add to Bag — {formatPrice(product.price * quantity)}</span>
                  )}
                </button>
              </div>
            </div>

            <dl className="mt-8 divide-y divide-[#E6E5E0] border-t border-[#E6E5E0] text-xs">
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#6B6A65]">Materials</dt>
                <dd className="text-right text-[#141413]">{product.materials}</dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#6B6A65]">Dimensions</dt>
                <dd className="text-right text-[#141413] tabular-nums">{product.dimensions}</dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#6B6A65]">Weight</dt>
                <dd className="text-right text-[#141413] tabular-nums">{product.weight}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
