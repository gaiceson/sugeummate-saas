import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { reportPaymentAction, requestTaxAction } from '@/app/actions';
import { CopyButton } from '@/components/CopyButton';
import { Flash, param, type SearchParams } from '@/components/Flash';
import { InvoiceTable } from '@/components/InvoiceTable';
import { LangToggle } from '@/components/LangToggle';
import { LegalLinks } from '@/components/SiteChrome';
import { getAuth } from '@/lib/auth/current';
import { daysBetween, koreanDate, kstDate, kstDateTime } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { orNotFound } from '@/lib/page';
import { limitsFor } from '@/lib/plans';
import { clientIp, hit } from '@/lib/rate-limit';
import { getPortal, recordView } from '@/lib/services/portal';
import { formatWon } from '@/lib/tax';

export async function generateMetadata(): Promise<Metadata> {
  // Link previews show this title, so it says what the page is without giving away who owes what.
  return { title: (await getI18n()).d.portal.heading, robots: { index: false, follow: false } };
}

export default async function PortalPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<SearchParams> }) {
  const { token } = await params;
  const query = await searchParams;
  const { d, locale } = await getI18n();
  const t = d.portal;
  const db = getDb();
  const { invoice: inv, workspace: w, items, files, pendingReport, openTaxRequest } = orNotFound(() => getPortal(db, token));

  // The seller checking their own link, and the redirect after a form, are not client views.
  const h = await headers();
  const own = (await getAuth())?.workspace.id === w.id;
  const afterForm = param(query, 'ok') || param(query, 'error');
  const ip = clientIp(h);
  if (!own && !afterForm && hit(db, 'portalView', `${ip}:${inv.id}`).ok) recordView(db, inv.id, ip, h.get('user-agent') ?? '');

  const paid = inv.paid_at !== null;
  const late = paid || pendingReport ? 0 : Math.max(0, daysBetween(inv.due_date, kstDate()));
  const fileUrl = (kind: string) => `/api/p/${encodeURIComponent(token)}/files/${kind}`;

  return (
    <>
      <main className="narrow portal stack" id="main">
        <header className="row between">
          {files.logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a private upload served by our own route
            <img src={fileUrl('logo')} alt={w.name} className="portal-logo" />
          ) : (
            <strong className="portal-name">{w.name}</strong>
          )}
          <LangToggle locale={locale} label={d.common.language} />
        </header>
        <Flash d={d} params={query} />

        <section className="card due">
          <p className="soft">
            {inv.client_name} {t.to}
          </p>
          <p className="due-label">{t.total}</p>
          <p className="amount" data-testid="portal-total">
            {formatWon(inv.total_amount)}
          </p>
          <p className="row">
            <span>
              {t.due} {locale === 'ko' ? koreanDate(inv.due_date) : inv.due_date}
            </span>
            {late > 0 && (
              <span className="badge badge-overdue">
                {late}
                {t.late}
              </span>
            )}
          </p>
        </section>

        {paid ? (
          <p className="flash flash-ok" data-testid="portal-paid">
            {t.paid}
          </p>
        ) : (
          <section className="card">
            <h2>{t.account}</h2>
            <div className="row between">
              <div>
                <p className="account" data-testid="portal-account">
                  {w.bank_name} {w.bank_account}
                </p>
                <p className="soft small">
                  {t.holder} {w.bank_holder}
                </p>
              </div>
              <CopyButton text={w.bank_account} label={t.copyAccount} done={d.common.copied} className="btn" />
            </div>
          </section>
        )}

        {limitsFor(w).branding && w.portal_message && <p className="card pre">{w.portal_message}</p>}

        <section className="card">
          <h2>
            {t.heading} <span className="soft small num">{inv.number}</span>
          </h2>
          <InvoiceTable d={d} invoice={inv} items={items} />
          {inv.memo && (
            <p className="pre" style={{ marginTop: 18 }}>
              {inv.memo}
            </p>
          )}
        </section>

        {!paid && (
          <section className="card" data-testid="pay-section">
            <h2>{t.payTitle}</h2>
            {pendingReport ? (
              <p>{t.payPending}</p>
            ) : (
              <>
                <p className="soft">{t.payBody}</p>
                <form action={reportPaymentAction} className="fields" style={{ marginTop: 14 }}>
                  <input type="hidden" name="token" value={token} />
                  <input type="hidden" name="amount" value={inv.total_amount} />
                  <div>
                    <label htmlFor="payerName">{t.payer}</label>
                    <input id="payerName" name="payerName" required maxLength={60} defaultValue={inv.client_name.slice(0, 60)} />
                  </div>
                  <div>
                    <label htmlFor="paidAt">{t.paidAt}</label>
                    <input id="paidAt" name="paidAt" type="datetime-local" required defaultValue={kstDateTime().replace(' ', 'T')} />
                  </div>
                  <div className="full">
                    <button className="btn btn-wide">{t.payCta}</button>
                  </div>
                </form>
              </>
            )}
          </section>
        )}

        {inv.tax_invoice === 1 && (
          <section className="card" data-testid="tax-section">
            <h2>{t.taxTitle}</h2>
            {openTaxRequest ? (
              <p>{t.taxPending}</p>
            ) : (
              <>
                <p className="soft">{t.taxBody}</p>
                <form action={requestTaxAction} className="fields" style={{ marginTop: 14 }}>
                  <input type="hidden" name="token" value={token} />
                  <div>
                    <label htmlFor="bizNo">{t.bizNo}</label>
                    <input id="bizNo" name="bizNo" required maxLength={20} placeholder="000-00-00000" inputMode="numeric" />
                  </div>
                  <div>
                    <label htmlFor="company">{t.company}</label>
                    <input id="company" name="company" required maxLength={100} defaultValue={inv.client_name} />
                  </div>
                  <div className="full">
                    <label htmlFor="taxEmail">{t.taxEmail}</label>
                    <input id="taxEmail" name="email" type="email" required maxLength={254} />
                  </div>
                  <div className="full">
                    <button className="btn btn-line btn-wide">{t.taxCta}</button>
                  </div>
                </form>
              </>
            )}
          </section>
        )}

        {(files.biz_license || files.bankbook) && (
          <section className="card" data-testid="portal-files">
            <h2>{t.files}</h2>
            <div className="row">
              {(['biz_license', 'bankbook'] as const).map(
                (kind) =>
                  files[kind] && (
                    <a key={kind} className="btn btn-line" href={fileUrl(kind)} download>
                      {t[kind]} {t.download}
                    </a>
                  ),
              )}
            </div>
          </section>
        )}

        <section className="card">
          <h2>{t.seller}</h2>
          <dl className="kv">
            <dt>{d.footer.company}</dt>
            <dd>{w.name}</dd>
            {w.ceo_name && (
              <>
                <dt>{t.ceo}</dt>
                <dd>{w.ceo_name}</dd>
              </>
            )}
            {w.biz_no && (
              <>
                <dt>{t.bizNo}</dt>
                <dd className="num">{w.biz_no}</dd>
              </>
            )}
            {w.contact && (
              <>
                <dt>{t.contact}</dt>
                <dd>{w.contact}</dd>
              </>
            )}
          </dl>
        </section>
      </main>
      <footer className="site-footer">
        <div className="narrow stack-s">
          <p>
            {t.footer}. {t.privacy}
          </p>
          <LegalLinks d={d} />
        </div>
      </footer>
    </>
  );
}
