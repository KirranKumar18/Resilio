import { useEffect, useRef } from 'react';
import { Search, ShoppingBag, X } from 'lucide-react';
import type { Category } from '../types';

const CATEGORIES: Category[] = ['All', 'Desk', 'Drinkware', 'Carry'];

interface HeaderProps {
  preview?: boolean;
  activeCategory: Category;
  onSelectCategory: (category: Category) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  cartCount: number;
  onOpenCart: () => void;
}

export function Header({
  preview,
  activeCategory,
  onSelectCategory,
  searchQuery,
  onSearchChange,
  cartCount,
  onOpenCart,
}: HeaderProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (preview) return;
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (
        event.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <header className="sticky top-0 z-30 border-b border-[#E6E5E0] bg-[#FAFAF8]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-8">
          <a
            href="#top"
            translate="no"
            onClick={(e) => {
              e.preventDefault();
              onSelectCategory('All');
              onSearchChange('');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="text-sm font-semibold tracking-[0.18em] text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-4 focus-visible:ring-offset-[#FAFAF8]"
          >
            RESILIO
          </a>

          <nav aria-label="Product categories" className="hidden items-center gap-6 md:flex">
            {CATEGORIES.map((category) => {
              const isActive = activeCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => {
                    onSelectCategory(category);
                    document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className={`relative py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-4 focus-visible:ring-offset-[#FAFAF8] ${
                    isActive
                      ? 'font-medium text-[#141413]'
                      : 'text-[#6B6A65] hover:text-[#141413]'
                  }`}
                >
                  {category}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[21px] h-[1.5px] bg-[#141413]"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex items-center">
            <label htmlFor="store-search" className="sr-only">
              Search objects
            </label>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#6B6A65]"
            />
            <input
              ref={searchInputRef}
              id="store-search"
              name="search"
              type="search"
              autoComplete="off"
              spellCheck={false}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search objects…"
              className="h-9 w-36 rounded-sm border border-[#E6E5E0] bg-white pl-8 pr-7 text-sm text-[#141413] placeholder:text-[#8B8A84] transition-colors focus-visible:border-[#141413] focus-visible:outline-none sm:w-52"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => onSearchChange('')}
                className="absolute right-2 rounded-sm p-0.5 text-[#6B6A65] hover:text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute right-2 hidden font-mono text-[10px] text-[#8B8A84] sm:inline-block"
              >
                /
              </kbd>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenCart}
            aria-label={`Open shopping bag, ${cartCount} items`}
            className="inline-flex h-9 items-center gap-2 rounded-sm border border-[#E6E5E0] bg-white px-3 text-sm font-medium text-[#141413] transition-colors hover:border-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FAFAF8]"
          >
            <ShoppingBag aria-hidden="true" className="h-4 w-4" />
            <span>Bag</span>
            <span className="tabular-nums text-[#6B6A65]">({cartCount})</span>
          </button>
        </div>
      </div>
    </header>
  );
}
