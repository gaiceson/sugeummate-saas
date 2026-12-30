import Link from 'next/link';
import { Flash, param, type SearchParams } from '@/components/Flash';
import { StatusBadge } from '@/components/StatusBadge';
import { requireAuth } from '@/lib/auth/current';
import { kstDate } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { filterQuery, parseFilter } from '@/lib/filters';
import { getI18n } from '@/lib/i18n/server';
import { limitsFor } from '@/lib/plans';
import { countActive, getSummary, listInvoices, markOverdue } from '@/lib/services/invoices';
import { hasBankInfo } from '@/lib/services/workspace';
import { formatWon } from '@/lib/tax';
import { STATUSES } from '@/lib/types';

const PAGE_SIZE = 30;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { workspace } = await requireAuth();
  const { d } = await getI18n();
  const t = d.dash;
  const params = await searchParams;
  const db = getDb();
  // The cron does this every night; doing it here too keeps the screen right even if the cron was missed.
  markOverdue(db, undefined, workspace.id);
  const filter = parseFilter((n) => param(params, n));
  const page = Math.max(1, Math.min(100_000, Number.parseInt(param(params, 'page'), 10) || 1));
  const { rows, total } = listInvoices(db, workspace.id, filter, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  const s = getSummary(db, workspace.id);
  const active = countActive(db, workspace.id);
  const limits = limitsFor(workspace);
  const today = kstDate();
  const filtered = Object.keys(filter).length > 0;

  return (
    <div className="stack">
      <header className="row between">
        <h1>{t.title}</h1>
        <div className="row">
          <span className="soft small" data-testid="active-count">
            {t.active} {active}
            {Number.isFinite(limits.activeInvoices) && ` / ${limits.activeInvoices}`}
          </span>
          <Link href="/dashboard/invoices/new" className="btn">
            {d.nav.newInvoice}
          </Link>
        </div>
      </header>
      <Flash d={d} params={params} />
      {!hasBankInfo(workspace) && (
        <div className="notice">
          <p>{t.setup}</p>
          <Link href="/dashboard/settings" className="btn btn-s">
            {t.setupCta}
          </Link>
        </div>
      )}

      <dl className="cards" data-testid="summary">
        <div className="stat stat-main">
          <dt>{t.unpaid}</dt>
          <dd data-testid="stat-unpaid">{formatWon(s.unpaid)}</dd>
        </div>
        <div className={s.overdueCount ? 'stat stat-late' : 'stat'}>
          <dt>{t.overdue}</dt>
          <dd>
            {s.overdueCount}
            {t.cases}
            {s.overdueCount > 0 && <small>{formatWon(s.overdueAmount)}</small>}
          </dd>
        </div>
        <div className="stat">
          <dt>{t.collected}</dt>
          <dd>{formatWon(s.collected)}</dd>
        </div>
        <div className="stat">
          <dt>{t.billed}</dt>
          <dd>{formatWon(s.billed)}</dd>
        </div>
        <div className="stat">
          <dt>{t.vat}</dt>
          <dd>{formatWon(s.vat)}</dd>
        </div>
        <div className="stat">
          <dt>{t.withholding}</dt>
          <dd>{formatWon(s.withholding)}</dd>
        </div>
      </dl>

      <section className="card stack">
        <form className="filter" method="get">
          <div>
            <label htmlFor="q">{t.search}</label>
            <input id="q" name="q" type="search" defaultValue={filter.q} maxLength={100} />
          </div>
          <div>
            <label htmlFor="status">{t.statusLabel}</label>
            <select id="status" name="status" defaultValue={filter.status ?? ''}>
              <option value="">{t.all}</option>
              <option value="unpaid">{t.unpaidFilter}</option>
              {STATUSES.map((v) => (
                <option key={v} value={v}>
                  {d.status[v]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="from">{t.from}</label>
            <input id="from" name="from" type="date" defaultValue={filter.from} />
          </div>
          <div>
            <label htmlFor="to">{t.to}</label>
            <input id="to" name="to" type="date" defaultValue={filter.to} />
          </div>
          <button className="btn btn-line">{t.apply}</button>
        </form>

        {rows.length === 0 ? (
          <div className="empty">
            {filtered ? (
              <p>{t.noMatch}</p>
            ) : (
              <>
                <h2>{t.emptyTitle}</h2>
                <p className="soft">{t.emptyBody}</p>
                <div className="row">
                  <Link href="/dashboard/invoices/new" className="btn">
                    {d.nav.newInvoice}
                  </Link>
                  <Link href="/dashboard/invoices/new?sample=1" className="btn btn-line">
                    {t.trySample}
                  </Link>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="list" data-testid="invoice-list">
              <thead>
                <tr>
                  <th>{t.number}</th>
                  <th>{t.client}</th>
                  <th>{t.statusLabel}</th>
                  <th className="right">{t.amount}</th>
                  <th>{t.issue}</th>
                  <th>{t.due}</th>
                  <th className="right">{t.views}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id}>
                    <td className="num">{i.number}</td>
                    <td>
                      <Link href={`/dashboard/invoices/${i.id}`}>{i.client_name}</Link>
                    </td>
                    <td>
                      <StatusBadge d={d} status={i.status} dueDate={i.due_date} today={today} />
                    </td>
                    <td className="num right">{formatWon(i.total_amount)}</td>
                    <td className="num" data-label={t.issue}>
                      {i.issue_date}
                    </td>
                    <td className="num" data-label={t.due}>
                      {i.due_date}
                    </td>
                    <td className="num right" data-label={t.views}>
                      {i.view_count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="row between">
          {limits.csv ? (
            // A download, not a page: <Link> would prefetch and try to render it.
            <a className="btn btn-line btn-s" href={`/api/export/invoices${filterQuery(filter)}`} download>
              {t.csv}
            </a>
          ) : (
            <Link className="small" href="/dashboard/billing">
              {t.csvLocked}
            </Link>
          )}
          <div className="row">
            {page > 1 && (
              <Link className="btn btn-line btn-s" href={`/dashboard${filterQuery(filter, { page: String(page - 1) })}`}>
                {t.prev}
              </Link>
            )}
            {page * PAGE_SIZE < total && (
              <Link className="btn btn-line btn-s" href={`/dashboard${filterQuery(filter, { page: String(page + 1) })}`}>
                {t.next}
              </Link>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
