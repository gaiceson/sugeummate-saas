import Link from 'next/link';
import type { ReactNode } from 'react';
import { invoiceAction } from '@/app/actions';
import { ConfirmButton } from '@/components/ConfirmButton';
import { CopyButton } from '@/components/CopyButton';
import { Flash, type SearchParams } from '@/components/Flash';
import { InvoiceTable } from '@/components/InvoiceTable';
import { Reminders } from '@/components/Reminders';
import { StatusBadge } from '@/components/StatusBadge';
import { listActivity } from '@/lib/activity';
import { requireAuth } from '@/lib/auth/current';
import { kstDate, kstDateTime } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { getAppUrl } from '@/lib/env';
import { getI18n } from '@/lib/i18n/server';
import { orNotFound } from '@/lib/page';
import { suggestKind } from '@/lib/reminders';
import { getInvoiceDetail, isEditable, markOverdue, portalPath, taxRef } from '@/lib/services/invoices';

/** `seen`: the payment report or tax request on this page, so a stale page cannot act on a newer one. */
function Op({ id, op, seen = '', children }: { id: string; op: string; seen?: string; children: ReactNode }) {
  return (
    <form action={invoiceAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="seen" value={seen} />
      {children}
    </form>
  );
}

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { workspace } = await requireAuth();
  const { id } = await params;
  const { d } = await getI18n();
  const t = d.detail;
  const db = getDb();
  markOverdue(db, undefined, workspace.id);
  const { invoice: inv, items, views, taxRequests, reports } = orNotFound(() => getInvoiceDetail(db, workspace.id, id));
  const today = kstDate();
  const published = inv.published_at !== null;
  const link = published ? `${getAppUrl()}${portalPath(db, inv)}` : '';
  const report = reports.find((r) => r.state === 'pending');
  const openTax = taxRequests.find((r) => r.issued_at === null);
  const contact = [inv.contact_name, inv.contact_email, inv.contact_phone].filter(Boolean).join(' · ');

  return (
    <div className="stack">
      <header className="stack-s">
        <div className="row between">
          <div className="row">
            <h1>{inv.client_name}</h1>
            <StatusBadge d={d} status={inv.status} dueDate={inv.due_date} today={today} />
          </div>
          <div className="row">
            {!published && (
              <Op id={id} op="publish">
                <button className="btn">{t.publish}</button>
              </Op>
            )}
            {published && !inv.paid_at && !report && (
              <Op id={id} op="paid">
                <button className="btn">{t.markPaid}</button>
              </Op>
            )}
            {inv.paid_at && (
              <Op id={id} op="reopen">
                <button className="btn btn-line">{t.reopen}</button>
              </Op>
            )}
            {isEditable(inv) && (
              <Link href={`/dashboard/invoices/${id}/edit`} className="btn btn-line">
                {t.edit}
              </Link>
            )}
            {!inv.paid_at && (
              <Op id={id} op="delete">
                <ConfirmButton message={t.deleteConfirm} className="btn btn-danger">
                  {d.common.delete}
                </ConfirmButton>
              </Op>
            )}
          </div>
        </div>
        <p className="soft small">
          {inv.number} · {d.dash.due} {inv.due_date} · {d.taxMode[inv.tax_mode]}
          {contact && ` · ${contact}`}
        </p>
      </header>
      <Flash d={d} params={await searchParams} />

      {report && (
        <section className="card todo" data-testid="payment-report">
          <h2>{t.reported}</h2>
          <p>{t.reportedBody}</p>
          <dl className="kv" style={{ marginBlock: 14 }}>
            <dt>{t.payer}</dt>
            <dd>{report.payer_name}</dd>
            <dt>{t.paidAt}</dt>
            <dd>{report.paid_at}</dd>
          </dl>
          <div className="row">
            <Op id={id} op="paid" seen={report.id}>
              <button className="btn">{t.confirmPaid}</button>
            </Op>
            <Op id={id} op="reject" seen={report.id}>
              <button className="btn btn-line">{t.reject}</button>
            </Op>
          </div>
        </section>
      )}
      {openTax && (
        <section className="card todo" data-testid="tax-request">
          <h2>{t.taxRequested}</h2>
          <p>{t.taxBody}</p>
          <dl className="kv" style={{ marginBlock: 14 }}>
            <dt>{t.bizNo}</dt>
            <dd>{openTax.biz_no}</dd>
            <dt>{t.company}</dt>
            <dd>{openTax.company}</dd>
            <dt>{t.taxEmail}</dt>
            <dd>{openTax.email}</dd>
          </dl>
          <Op id={id} op="issued" seen={taxRef(inv, openTax)}>
            <button className="btn">{t.markIssued}</button>
          </Op>
        </section>
      )}

      {published && (
        <section className="card">
          <h2>{t.link}</h2>
          <p className="soft small">{t.linkHint}</p>
          <div className="row" style={{ marginTop: 12 }}>
            <input className="linkbox" readOnly value={link} aria-label={t.link} data-testid="portal-link" />
            <CopyButton text={link} label={t.copyLink} done={d.common.copied} className="btn" />
            <a className="btn btn-line" href={link} target="_blank" rel="noreferrer">
              {t.open}
            </a>
            <Op id={id} op="reissue">
              <ConfirmButton message={t.reissueConfirm} className="btn btn-line">
                {t.reissue}
              </ConfirmButton>
            </Op>
          </div>
        </section>
      )}

      <div className="cols">
        <section className="card">
          <h2>{d.portal.heading}</h2>
          <InvoiceTable d={d} invoice={inv} items={items} />
          {inv.memo && (
            <p className="pre soft" style={{ marginTop: 16 }}>
              {inv.memo}
            </p>
          )}
        </section>
        {published && !inv.paid_at && (
          <section className="card">
            <h2>{t.reminders}</h2>
            <p className="soft small">{t.remindersHint}</p>
            <div style={{ marginTop: 12 }}>
              <Reminders
                t={t}
                copied={d.common.copied}
                suggested={suggestKind(inv.due_date, today)}
                ctx={{
                  sellerName: workspace.name,
                  clientName: inv.client_name,
                  contactName: inv.contact_name,
                  number: inv.number,
                  total: inv.total_amount,
                  dueDate: inv.due_date,
                  bank: `${workspace.bank_name} ${workspace.bank_account} (${workspace.bank_holder})`,
                  link,
                  today,
                }}
              />
            </div>
          </section>
        )}
      </div>

      <div className="cols">
        {published && (
          <section className="card" data-testid="views">
            <h2>{t.views}</h2>
            {views.length === 0 ? (
              <p className="soft">{t.noViews}</p>
            ) : (
              <>
                <dl className="kv">
                  <dt>{t.viewCount}</dt>
                  <dd data-testid="view-count">{inv.view_count}</dd>
                  <dt>{t.first}</dt>
                  <dd className="num">{kstDateTime(inv.first_viewed_at!)}</dd>
                  <dt>{t.last}</dt>
                  <dd className="num">{kstDateTime(inv.last_viewed_at!)}</dd>
                </dl>
                <div className="table-wrap" style={{ marginTop: 12 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>{t.time}</th>
                        <th>{t.ip}</th>
                        <th>{t.device}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {views.slice(0, 10).map((v) => (
                        <tr key={v.id}>
                          <td className="num">{kstDateTime(v.viewed_at)}</td>
                          <td className="num">{v.ip}</td>
                          <td className="small soft">{v.user_agent.slice(0, 60)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        )}
        <section className="card">
          <h2>{t.activity}</h2>
          <table>
            <tbody>
              {listActivity(db, workspace.id, id).map((a) => (
                <tr key={a.id}>
                  <td className="num small">{kstDateTime(a.created_at)}</td>
                  <td>{d.activity[a.action as keyof typeof d.activity]}</td>
                  <td className="small soft">{a.actor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
