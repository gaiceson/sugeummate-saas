'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

export function SideNav({ links, label }: { links: [string, string][]; label: string }) {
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
    for (const [href] of links) router.prefetch(href);
  }, [links, router]);

  const current = pendingHref ?? path;
  return (
    <>
      {pendingHref && pendingHref !== path && <div className="nav-progress" aria-hidden="true" />}
      <nav className="menu" aria-label={label}>
        {links.map(([href, text]) => (
          // onNavigate, not onClick: opening a tab in a new window must not move the highlight here.
          <Link key={href} href={href} aria-current={current === href ? 'page' : undefined} onNavigate={() => setPendingHref(href)}>
            {text}
          </Link>
        ))}
      </nav>
    </>
  );
}
