import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { logoutAction } from '@/app/actions';
import { LangToggle } from '@/components/LangToggle';
import { SideNav } from '@/components/SideNav';
import { LegalLinks, Logo } from '@/components/SiteChrome';
import { ContactButton, HelpButton } from '@/components/Support';
import { requireAuth } from '@/lib/auth/current';
import { getI18n } from '@/lib/i18n/server';
import { effectivePlan } from '@/lib/plans';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).d.nav.dashboard, robots: { index: false, follow: false } };
}

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, workspace } = await requireAuth();
  const { d, locale } = await getI18n();
  const links: [string, string][] = [
    ['/dashboard', d.nav.dashboard],
    ['/dashboard/invoices/new', d.nav.newInvoice],
    ['/dashboard/settings', d.nav.settings],
    ['/dashboard/team', d.nav.team],
    ['/dashboard/billing', d.nav.billing],
  ];
  return (
    <div className="app">
      <a href="#main" className="skip">
        {d.common.skip}
      </a>
      <aside className="side">
        <Logo href="/dashboard" />
        <div className="row">
          <strong data-testid="workspace-name">{workspace.name}</strong>
          <span className="badge badge-plan" data-testid="plan-badge">
            {d.pricing[effectivePlan(workspace)].name}
          </span>
        </div>
        <SideNav links={links} label={d.common.mainNav} support={[['/dashboard/guide', d.support.guide]]} supportLabel={d.support.nav}>
          <ContactButton t={d.support} copied={d.common.copied} className="menu-btn" />
        </SideNav>
        <div className="foot">
          <LangToggle locale={locale} label={d.common.language} />
          <span className="small soft side-email" title={user.email}>
            {user.email}
          </span>
          <form action={logoutAction}>
            <button className="btn btn-line btn-s">{d.nav.logout}</button>
          </form>
          <LegalLinks d={d} refund={d.support.refund} />
        </div>
      </aside>
      <div className="main">
        <div className="topbar">
          <HelpButton t={d.support} />
        </div>
        <main id="main">{children}</main>
        {/* Phones only: on wider screens these links are at the bottom of the sidebar. */}
        <footer className="small">
          <LegalLinks d={d} refund={d.support.refund} />
        </footer>
      </div>
    </div>
  );
}
