'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

type Links = [href: string, text: string][];

/** `support` is a second group under a divider, with `children` after its links. */
export function SideNav({ links, label, support, supportLabel, children }: { links: Links; label: string; support: Links; supportLabel: string; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  // The tab just chosen, highlighted before the server answers.
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    setPendingHref(null);
  }

  useEffect(() => {
    for (const [href] of [...links, ...support]) router.prefetch(href);
  }, [links, support, router]);

  const current = pendingHref ?? path;
  const items = (group: Links) =>
    group.map(([href, text]) => (
      // onNavigate, not onClick: opening a tab in a new window must not move the highlight here.
      <Link key={href} href={href} aria-current={current === href ? 'page' : undefined} onNavigate={() => setPendingHref(href)}>
        {text}
      </Link>
    ));
  return (
    <>
      {pendingHref && pendingHref !== path && <div className="nav-progress" aria-hidden="true" />}
      <nav className="menu" aria-label={label}>
        {items(links)}
      </nav>
      <nav className="menu support" aria-label={supportLabel}>
        {items(support)}
        {children}
      </nav>
    </>
  );
}
