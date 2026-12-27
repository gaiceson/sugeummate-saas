import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { logoutAction } from '@/app/actions';
import { LangToggle } from '@/components/LangToggle';
import { SideNav } from '@/components/SideNav';
import { LegalLinks, Logo } from '@/components/SiteChrome';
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
        <SideNav links={links} label={d.common.mainNav} />
        <div className="foot">
          <LangToggle locale={locale} label={d.common.language} />
          <span className="small soft">{user.email}</span>
          <form action={logoutAction}>
            <button className="btn btn-line btn-s">{d.nav.logout}</button>
          </form>
        </div>
      </aside>
      <div className="main">
        <main id="main">{children}</main>
        <footer className="small" style={{ marginTop: 40 }}>
          <LegalLinks d={d} />
        </footer>
      </div>
    </div>
  );
}
