'use client';

import { usePathname } from 'next/navigation';
import type { Locale } from '@/lib/types';

/** Plain links to /api/lang, so it works without JavaScript too. */
export function LangToggle({ locale, label }: { locale: Locale; label: string }) {
  const path = usePathname() || '/';
  const href = (l: Locale, query = '') => `/api/lang?l=${l}&next=${encodeURIComponent(path + query)}`;
  // Read on click, not with useSearchParams, which would opt static pages out of prerendering.
  const keepQuery = (a: HTMLAnchorElement, l: Locale) => {
    const q = new URLSearchParams(window.location.search);
    q.delete('ok');
    q.delete('error');
    a.href = href(l, q.size ? `?${q}` : '');
  };
  return (
    <span className="lang" role="group" aria-label={label}>
      {(['ko', 'en'] as const).map((l) => (
        <a key={l} href={href(l)} onClick={(e) => keepQuery(e.currentTarget, l)} hrefLang={l} rel="nofollow" aria-current={locale === l ? 'true' : undefined}>
          {l.toUpperCase()}
        </a>
      ))}
    </span>
  );
}
