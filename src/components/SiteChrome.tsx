import Link from 'next/link';
import type { Dict } from '@/lib/i18n';
import { BUSINESS } from '@/lib/legal';
import type { Locale } from '@/lib/types';
import { LangToggle } from './LangToggle';

export function Logo({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="logo">
      <span className="logo-mark" aria-hidden="true" />
      수금메이트
    </Link>
  );
}

export function SiteHeader({ d, locale, loggedIn }: { d: Dict; locale: Locale; loggedIn: boolean }) {
  return (
    <header className="site-header">
      <a href="#main" className="skip">
        {d.common.skip}
      </a>
      <div className="wrap">
        <Logo />
        <nav className="nav" aria-label={d.common.mainNav}>
          <Link href="/#features">{d.nav.features}</Link>
          <Link href="/#pricing">{d.nav.pricing}</Link>
          {loggedIn ? (
            <Link href="/dashboard" className="btn btn-s">
              {d.nav.dashboard}
            </Link>
          ) : (
            <>
              <Link href="/login">{d.nav.login}</Link>
              <Link href="/signup" className="btn btn-s">
                {d.nav.signup}
              </Link>
            </>
          )}
          <LangToggle locale={locale} label={d.common.language} />
        </nav>
      </div>
    </header>
  );
}

export function LegalLinks({ d }: { d: Dict }) {
  return (
    <nav className="links" aria-label={d.common.legalNav}>
      <Link href="/terms">{d.footer.terms}</Link>
      <Link href="/privacy">{d.footer.privacy}</Link>
      <Link href="/refund">{d.footer.refund}</Link>
    </nav>
  );
}

export function BusinessInfo({ d }: { d: Dict }) {
  const rows = [
    [d.footer.company, BUSINESS.name],
    [d.footer.representative, BUSINESS.representative],
    [d.footer.regNo, BUSINESS.regNo],
    [d.footer.mailOrder, BUSINESS.mailOrderNo],
    [d.footer.address, BUSINESS.address],
    [d.footer.contact, BUSINESS.email],
  ];
  return (
    <dl className="biz">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SiteFooter({ d }: { d: Dict }) {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <LegalLinks d={d} />
        <BusinessInfo d={d} />
      </div>
    </footer>
  );
}
