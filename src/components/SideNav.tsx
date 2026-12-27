'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function SideNav({ links, label }: { links: [string, string][]; label: string }) {
  const path = usePathname();
  return (
    <nav className="menu" aria-label={label}>
      {links.map(([href, text]) => (
        <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>
          {text}
        </Link>
      ))}
    </nav>
  );
}
