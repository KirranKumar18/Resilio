import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { Product } from '../types';
import { formatPrice } from '../utils/format';

interface ProductCardProps {
  product: Product;
  onOpenDetail: (product: Product, selectedVariantId: string) => void;
  onQuickAdd: (product: Product, variantId: string) => void;
}

export function ProductCard({ product, onOpenDetail, onQuickAdd }: ProductCardProps) {
  const [selectedVariantId, setSelectedVariantId] = useState(product.variants[0].id);
  const selectedVariant =
    product.variants.find((v) => v.id === selectedVariantId) ?? product.variants[0];

  return (
    <article className="group flex flex-col">
      <div className="relative aspect-square overflow-hidden rounded-sm border border-[#E6E5E0] bg-[#F3F2EE]">
        <button
          type="button"
          onClick={() => onOpenDetail(product, selectedVariant.id)}
          aria-label={`View details for ${product.name}`}
          className="block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#141413]"
        >
          <img
            src={product.image}
            alt={product.name}
            width={600}
            height={600}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          />
        </button>

        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-end opacity-100 transition-opacity duration-200 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
          <button
            type="button"
            onClick={() => onQuickAdd(product, selectedVariant.id)}
            aria-label={`Quick add ${product.name} in ${selectedVariant.name} to bag`}
            className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-sm border border-[#E6E5E0] bg-[#FAFAF8]/95 px-2.5 text-xs font-medium text-[#141413] shadow-xs backdrop-blur-xs transition-colors hover:border-[#141413] hover:bg-[#141413] hover:text-[#FAFAF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
          >
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
            <span>Quick Add</span>
          </button>
        </div>
      </div>

      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium text-[#141413]">
            <button
              type="button"
              onClick={() => onOpenDetail(product, selectedVariant.id)}
              className="text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
            >
              {product.name}
            </button>
          </h3>
          <p className="mt-0.5 truncate text-xs text-[#6B6A65]">{product.shortSpec}</p>
        </div>

        <span className="shrink-0 text-sm font-medium text-[#141413] tabular-nums">
          {formatPrice(product.price)}
        </span>
      </div>

      <div className="mt-2.5 flex items-center gap-2">
        <div className="flex items-center gap-1.5" role="group" aria-label={`Finishes for ${product.name}`}>
          {product.variants.map((variant) => {
            const isSelected = variant.id === selectedVariant.id;
            return (
              <button
                key={variant.id}
                type="button"
                aria-label={variant.name}
                aria-pressed={isSelected}
                title={variant.name}
                onClick={() => setSelectedVariantId(variant.id)}
                className={`flex h-4 w-4 items-center justify-center rounded-full transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-1 ${
                  isSelected ? 'ring-1 ring-[#141413] ring-offset-2 ring-offset-[#FAFAF8]' : 'hover:scale-110'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="h-3 w-3 rounded-full border border-black/15"
                  style={{ backgroundColor: variant.hex }}
                />
              </button>
            );
          })}
        </div>
        <span className="truncate text-[11px] text-[#6B6A65]">{selectedVariant.name}</span>
      </div>
    </article>
  );
}
