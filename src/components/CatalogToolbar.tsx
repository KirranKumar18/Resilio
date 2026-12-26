import type { Category, SortOption } from '../types';

const CATEGORIES: Category[] = ['All', 'Desk', 'Drinkware', 'Carry'];

interface CatalogToolbarProps {
  activeCategory: Category;
  onSelectCategory: (category: Category) => void;
  categoryCounts: Record<Category, number>;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  resultCount: number;
  searchQuery: string;
  onClearSearch: () => void;
}

export function CatalogToolbar({
  activeCategory,
  onSelectCategory,
  categoryCounts,
  sortBy,
  onSortChange,
  resultCount,
  searchQuery,
  onClearSearch,
}: CatalogToolbarProps) {
  return (
    <div className="flex flex-col gap-4 border-b border-[#E6E5E0] pb-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter by category">
        {CATEGORIES.map((category) => {
          const isActive = activeCategory === category;
          return (
            <button
              key={category}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectCategory(category)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-sm px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FAFAF8] ${
                isActive
                  ? 'bg-[#141413] text-[#FAFAF8]'
                  : 'border border-[#E6E5E0] bg-white text-[#575652] hover:border-[#141413] hover:text-[#141413]'
              }`}
            >
              <span>{category}</span>
              <span
                className={`tabular-nums ${
                  isActive ? 'text-[#C8C7C2]' : 'text-[#8B8A84]'
                }`}
              >
                {categoryCounts[category]}
              </span>
            </button>
          );
        })}

        {searchQuery && (
          <button
            type="button"
            onClick={onClearSearch}
            className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-sm border border-[#E6E5E0] bg-[#F3F2EE] px-2.5 text-xs text-[#141413] hover:border-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
          >
            <span>“{searchQuery}”</span>
            <span aria-hidden="true" className="text-[#6B6A65]">×</span>
          </button>
        )}
      </div>

      <div className="flex items-center justify-between gap-4 sm:justify-end">
        <p className="text-xs text-[#6B6A65] tabular-nums">
          {resultCount} {resultCount === 1 ? 'object' : 'objects'}
        </p>

        <div className="flex items-center gap-2">
          <label htmlFor="sort-select" className="text-xs text-[#6B6A65]">
            Sort
          </label>
          <select
            id="sort-select"
            name="sort"
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SortOption)}
            className="h-8 rounded-sm border border-[#E6E5E0] bg-white px-2.5 text-xs font-medium text-[#141413] transition-colors hover:border-[#141413] focus-visible:border-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
          >
            <option value="featured">Featured</option>
            <option value="price-asc">Price: Low to High</option>
            <option value="price-desc">Price: High to Low</option>
            <option value="name-asc">Name: A–Z</option>
          </select>
        </div>
      </div>
    </div>
  );
}
