import { useEffect, useMemo, useRef, useState } from 'react';
import { CartDrawer } from './components/CartDrawer';
import { CatalogToolbar } from './components/CatalogToolbar';
import { CheckoutModal } from './components/CheckoutModal';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { ProductCard } from './components/ProductCard';
import { ProductDetailModal } from './components/ProductDetailModal';
import { fetchProducts } from './api';
import './storefront-v2.css';
import type { CartItem, Category, Product, SortOption } from './types';

const CART_STORAGE_KEY = 'resilio_cart_v1';

function readInitialCategory(): Category {
  const param = new URLSearchParams(window.location.search).get('category');
  if (param === 'Desk' || param === 'Drinkware' || param === 'Carry') {
    return param;
  }
  return 'All';
}

function readInitialCart(): CartItem[] {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function App({ design = 'v1', preview }: {design?:'v1'|'v2'; preview?:Product[]}) {
  const renderReported = useRef(false);
  const [products, setProducts] = useState<Product[]>(preview ?? []);
  const [isLoadingProducts, setIsLoadingProducts] = useState(!preview);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [activeCategory, setActiveCategory] = useState<Category>(() => preview ? 'All' : readInitialCategory());
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('featured');
  const [cart, setCart] = useState<CartItem[]>(() => preview ? [] : readInitialCart());
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [detailState, setDetailState] = useState<{
    product: Product | null;
    variantId: string | null;
  }>({ product: null, variantId: null });
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    let active = true;
    setIsLoadingProducts(true);
    setProductsError(null);
    fetchProducts(controller.signal)
      .then(data => { if (active) setProducts(data); })
      .catch(() => { if (active) setProductsError('The store could not connect. Please try again.'); })
      .finally(() => { if (active) setIsLoadingProducts(false); });
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [catalogAttempt]);

  useEffect(() => {
    if (preview || isLoadingProducts || productsError || renderReported.current || document.hidden) return;
    let cancelled = false;
    const started = performance.now();
    const visibleImages = Array.from(document.images).filter(img =>
      img.loading !== 'lazy' || img.getBoundingClientRect().top < window.innerHeight);
    const complete = Promise.allSettled([
      document.fonts.ready,
      ...visibleImages.map(img => img.decode()),
    ]);
    const timer = window.setTimeout(() => { cancelled = true; }, Math.max(0, 60000 - started));
    void complete.then(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))).then(() => {
      if (cancelled || document.hidden || renderReported.current) return;
      const durationMs = Math.round(performance.now());
      if (durationMs > 60000) return;
      renderReported.current = true;
      void fetch('/api/render-completion', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ durationMs }), keepalive: true,
      }).catch(() => {});
    }).finally(() => window.clearTimeout(timer));
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [isLoadingProducts, productsError]);

  useEffect(() => {
    if (preview) return;
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // Ignore storage quota errors
    }
  }, [cart]);

  useEffect(() => {
    if (preview) return;
    const url = new URL(window.location.href);
    if (activeCategory === 'All') {
      url.searchParams.delete('category');
    } else {
      url.searchParams.set('category', activeCategory);
    }
    window.history.replaceState({}, '', url);
  }, [activeCategory]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 2400);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const categoryCounts = useMemo<Record<Category, number>>(() => {
    return {
      All: products.length,
      Desk: products.filter((p) => p.category === 'Desk').length,
      Drinkware: products.filter((p) => p.category === 'Drinkware').length,
      Carry: products.filter((p) => p.category === 'Carry').length,
    };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();

    const filtered = products.filter((product) => {
      const matchesCategory =
        activeCategory === 'All' || product.category === activeCategory;
      if (!matchesCategory) return false;
      if (!normalizedQuery) return true;
      return (
        product.name.toLowerCase().includes(normalizedQuery) ||
        product.shortSpec.toLowerCase().includes(normalizedQuery) ||
        product.category.toLowerCase().includes(normalizedQuery) ||
        product.materials.toLowerCase().includes(normalizedQuery)
      );
    });

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'price-asc':
          return a.price - b.price;
        case 'price-desc':
          return b.price - a.price;
        case 'name-asc':
          return a.name.localeCompare(b.name);
        case 'featured':
        default:
          return a.featuredOrder - b.featuredOrder;
      }
    });
  }, [activeCategory, searchQuery, sortBy, products]);

  const cartCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart],
  );

  function addToCart(product: Product, variantId: string, quantity = 1) {
    const variant =
      product.variants.find((v) => v.id === variantId) ?? product.variants[0];

    setCart((prev) => {
      const existingIndex = prev.findIndex(
        (item) => item.productId === product.id && item.variantId === variant.id,
      );
      if (existingIndex === -1) {
        return [...prev, { productId: product.id, variantId: variant.id, quantity }];
      }
      return prev.map((item, idx) =>
        idx === existingIndex
          ? { ...item, quantity: Math.min(20, item.quantity + quantity) }
          : item,
      );
    });

    setToastMessage(`Added ${product.name} (${variant.name}) to bag`);
  }

  function updateQuantity(productId: string, variantId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.productId !== productId || item.variantId !== variantId) {
            return item;
          }
          const nextQty = item.quantity + delta;
          return nextQty > 0 ? { ...item, quantity: Math.min(20, nextQty) } : null;
        })
        .filter((item): item is CartItem => item !== null),
    );
  }

  function removeItem(productId: string, variantId: string) {
    setCart((prev) =>
      prev.filter(
        (item) => !(item.productId === productId && item.variantId === variantId),
      ),
    );
  }

  return (
    <div data-design={design} inert={!!preview} className="min-h-screen bg-[#FAFAF8] text-[#141413]">
      <a
        href="#catalog"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-[#141413] focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-[#FAFAF8]"
      >
        Skip to catalog
      </a>

      <Header
        preview={!!preview}
        activeCategory={activeCategory}
        onSelectCategory={setActiveCategory}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        cartCount={cartCount}
        onOpenCart={() => setIsCartOpen(true)}
      />

      <main>
        <Hero onExploreCategory={setActiveCategory} />

        <section
          id="catalog"
          aria-labelledby="catalog-heading"
          className="mx-auto max-w-6xl scroll-mt-20 px-4 py-12 sm:px-6 lg:px-8 lg:py-16"
        >
          <div className="mb-6 flex items-baseline justify-between">
            <h2
              id="catalog-heading"
              className="text-lg font-medium tracking-tight text-[#141413]"
            >
              Objects
            </h2>
          </div>

          <CatalogToolbar
            activeCategory={activeCategory}
            onSelectCategory={setActiveCategory}
            categoryCounts={categoryCounts}
            sortBy={sortBy}
            onSortChange={setSortBy}
            resultCount={filteredProducts.length}
            searchQuery={searchQuery}
            onClearSearch={() => setSearchQuery('')}
          />

          {isLoadingProducts || productsError ? (
            <div className="my-16 text-center" role="status">
              <p className="text-sm text-[#575652]">{isLoadingProducts ? 'Loading objects…' : productsError}</p>
              {productsError && <button type="button" onClick={() => setCatalogAttempt(value => value + 1)}
                className="mt-4 border border-[#141413] px-4 py-2 text-xs">Try again</button>}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="my-16 flex flex-col items-center justify-center rounded-sm border border-[#E6E5E0] bg-white px-6 py-14 text-center">
              <p className="text-sm font-medium text-[#141413]">
                No objects match “{searchQuery}”
              </p>
              <p className="mt-1 text-xs text-[#6B6A65]">
                Try clearing your search or switching back to all categories.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setActiveCategory('All');
                }}
                className="mt-5 inline-flex h-9 items-center justify-center rounded-sm border border-[#141413] px-4 text-xs font-medium text-[#141413] transition-colors hover:bg-[#141413] hover:text-[#FAFAF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="mt-8 grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
              {filteredProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onOpenDetail={(prod, variantId) =>
                    setDetailState({ product: prod, variantId })
                  }
                  onQuickAdd={(prod, variantId) => addToCart(prod, variantId, 1)}
                />
              ))}
            </div>
          )}
        </section>
      </main>

      <Footer onSelectCategory={setActiveCategory} />

      <ProductDetailModal
        product={detailState.product}
        initialVariantId={detailState.variantId}
        onClose={() => setDetailState({ product: null, variantId: null })}
        onAddToCart={(product, variantId, quantity) => addToCart(product, variantId, quantity)}
      />

      <CartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        items={cart}
        products={products}
        onUpdateQuantity={updateQuantity}
        onRemoveItem={removeItem}
        onCheckout={() => {
          setIsCartOpen(false);
          setIsCheckoutOpen(true);
        }}
      />

      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        items={cart}
        products={products}
        onOrderComplete={() => setCart([])}
      />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-40 flex items-center gap-3 rounded-sm border border-[#141413] bg-[#141413] px-4 py-2.5 text-xs font-medium text-[#FAFAF8] shadow-lg"
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => {
              setToastMessage(null);
              setIsCartOpen(true);
            }}
            className="underline underline-offset-4 hover:text-[#D6D4CE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FAFAF8]"
          >
            View Bag
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
