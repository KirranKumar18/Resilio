import type { Category } from '../types';

interface HeroProps {
  onExploreCategory: (category: Category) => void;
}

export function Hero({ onExploreCategory }: HeroProps) {
  return (
    <section id="top" className="border-b border-[#E6E5E0]">
      <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-12 lg:gap-12 lg:px-8 lg:py-16">
        <div className="lg:col-span-5">
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#6B6A65]">
            Collection 04 · Studio &amp; Carry
          </p>
          <h1 className="mt-3 text-3xl font-medium tracking-[-0.025em] text-[#141413] text-balance sm:text-4xl lg:text-[42px] lg:leading-[1.12]">
            Quiet objects for daily work.
          </h1>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-[#575652]">
            Machined aluminum, vegetable-tanned leather, and kiln-fired stoneware. Made without visible logos or unnecessary ornament.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-4">
            <a
              href="#catalog"
              onClick={(e) => {
                e.preventDefault();
                onExploreCategory('All');
                document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="inline-flex h-10 items-center justify-center rounded-sm bg-[#141413] px-5 text-sm font-medium text-[#FAFAF8] transition-colors hover:bg-[#2C2C2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FAFAF8]"
            >
              Shop All Objects
            </a>
            <button
              type="button"
              onClick={() => {
                onExploreCategory('Desk');
                document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="inline-flex h-10 items-center justify-center rounded-sm border border-[#D8D7D1] bg-transparent px-4 text-sm font-medium text-[#141413] transition-colors hover:border-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FAFAF8]"
            >
              Desk Essentials
            </button>
          </div>

          <dl className="mt-9 grid grid-cols-3 gap-4 border-t border-[#E6E5E0] pt-5 text-xs">
            <div>
              <dt className="text-[#6B6A65]">Free Shipping</dt>
              <dd className="mt-0.5 font-medium text-[#141413] tabular-nums">Orders $120+</dd>
            </div>
            <div>
              <dt className="text-[#6B6A65]">Returns</dt>
              <dd className="mt-0.5 font-medium text-[#141413]">30-day studio trial</dd>
            </div>
            <div>
              <dt className="text-[#6B6A65]">Warranty</dt>
              <dd className="mt-0.5 font-medium text-[#141413]">2-year repair</dd>
            </div>
          </dl>
        </div>

        <div className="lg:col-span-7">
          <div className="overflow-hidden rounded-sm border border-[#E6E5E0] bg-[#F3F2EE]">
            <img
              src="/images/hero.jpg"
              alt="Oak workspace featuring a charcoal merino felt mat, linen notebook, machined black pen, and ceramic mug"
              width={1200}
              height={750}
              fetchPriority="high"
              className="aspect-[16/10] w-full object-cover"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
