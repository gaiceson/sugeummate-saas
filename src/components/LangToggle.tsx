'use client';

import { usePathname } from 'next/navigation';
import type { Locale } from '@/lib/types';

/** Plain links to /api/lang, so it works without JavaScript too. */
export function LangToggle({ locale, label }: { locale: Locale; label: string }) {
  const next = encodeURIComponent(usePathname() || '/');
  return (
    <span className="lang" role="group" aria-label={label}>
      {(['ko', 'en'] as const).map((l) => (
        <a key={l} href={`/api/lang?l=${l}&next=${next}`} hrefLang={l} rel="nofollow" aria-current={locale === l ? 'true' : undefined}>
          {l.toUpperCase()}
        </a>
      ))}
    </span>
  );
}
