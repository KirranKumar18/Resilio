import { useState, type FormEvent } from 'react';
import type { Category } from '../types';

interface FooterProps {
  onSelectCategory: (category: Category) => void;
}

export function Footer({ onSelectCategory }: FooterProps) {
  const [email, setEmail] = useState('');
  const [subscribed, setSubscribed] = useState(false);

  function handleSubscribe(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !email.includes('@')) return;
    setSubscribed(true);
    setEmail('');
  }

  return (
    <footer className="border-t border-[#E6E5E0] bg-white">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-12 lg:px-8">
        <div className="md:col-span-5">
          <span translate="no" className="text-sm font-semibold tracking-[0.18em] text-[#141413]">
            RESILIO
          </span>
          <p className="mt-3 max-w-xs text-xs leading-relaxed text-[#6B6A65]">
            Functional everyday objects crafted from raw metals, vegetable-tanned leather, and kiln-fired stoneware. Designed for quiet spaces.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-8 text-xs md:col-span-3">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#6B6A65]">
              Catalog
            </p>
            <ul className="mt-3 space-y-2">
              {(['All', 'Desk', 'Drinkware', 'Carry'] as Category[]).map((category) => (
                <li key={category}>
                  <a
                    href="#catalog"
                    onClick={(e) => {
                      e.preventDefault();
                      onSelectCategory(category);
                      document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="text-[#575652] hover:text-[#141413] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
                  >
                    {category === 'All' ? 'All Objects' : category}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#6B6A65]">
              Studio
            </p>
            <ul className="mt-3 space-y-2 text-[#575652]">
              <li>Shipping &amp; Returns</li>
              <li>2-Year Repair</li>
              <li>Material Care</li>
              <li>Portland, OR</li>
            </ul>
          </div>
        </div>

        <div className="md:col-span-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#6B6A65]">
            Dispatch Notes
          </p>
          <p className="mt-2 text-xs text-[#575652]">
            Occasional updates when new small-batch runs arrive. No marketing noise.
          </p>
          {subscribed ? (
            <p className="mt-3 text-xs font-medium text-[#2F5E4E]" role="status" aria-live="polite">
              Subscribed. You’ll hear from us only for new releases.
            </p>
          ) : (
            <form onSubmit={handleSubscribe} className="mt-3 flex gap-2">
              <label htmlFor="newsletter-email" className="sr-only">
                Email address
              </label>
              <input
                id="newsletter-email"
                name="newsletter"
                type="email"
                autoComplete="email"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com…"
                className="h-9 min-w-0 flex-1 rounded-sm border border-[#E6E5E0] bg-[#FAFAF8] px-3 text-xs text-[#141413] placeholder:text-[#8B8A84] focus-visible:border-[#141413] focus-visible:outline-none"
              />
              <button
                type="submit"
                className="h-9 shrink-0 rounded-sm border border-[#141413] bg-[#141413] px-3.5 text-xs font-medium text-[#FAFAF8] transition-colors hover:bg-[#2C2C2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141413]"
              >
                Subscribe
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="border-t border-[#E6E5E0]">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 px-4 py-4 text-[11px] text-[#6B6A65] sm:flex-row sm:px-6 lg:px-8">
          <p>© {new Date().getFullYear()} Resilio Goods. Demo storefront.</p>
          <p>Prices shown in USD.</p>
        </div>
      </div>
    </footer>
  );
}
