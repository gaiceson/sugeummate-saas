import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactButton } from '@/components/Support';
import { requireAuth } from '@/lib/auth/current';
import { addDays, koreanDate, kstDate } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { PRICES } from '@/lib/plans';
import { SAMPLE_TOTAL } from '@/lib/sample';
import { getProgress } from '@/lib/services/invoices';
import { hasBankInfo } from '@/lib/services/workspace';
import { formatWon } from '@/lib/tax';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).d.support.guide };
}

export default async function GuidePage() {
  const { workspace } = await requireAuth();
  const { d, locale } = await getI18n();
  const t = d.guide;
  const p = d.portal;
  const bank = hasBankInfo(workspace);
  const progress = getProgress(getDb(), workspace.id);
  const invoice = progress.latestId ? `/dashboard/invoices/${progress.latestId}` : '/dashboard';
  const steps = [
    { ...t.steps.bank, done: bank, href: '/dashboard/settings' },
    { ...t.steps.create, done: progress.published, href: '/dashboard/invoices/new' },
    { ...t.steps.send, done: progress.viewed, href: invoice },
    { ...t.steps.confirm, done: progress.paid, href: progress.published ? '/dashboard?status=unpaid' : '/dashboard' },
  ];
  const next = steps.findIndex((s) => !s.done);
  const due = addDays(kstDate(), 14);
  const account = bank ? `${workspace.bank_name} ${workspace.bank_account}` : t.preview.account;

  return (
    <div className="stack guide">
      <header>
        <h1>{d.support.guide}</h1>
        <p className="soft">{t.intro}</p>
      </header>

      <section className="card">
        <h2>{t.termsTitle}</h2>
        <dl className="terms">
          {t.terms.map((term) => (
            <div key={term.name}>
              <dt>{term.name}</dt>
              <dd>{term.body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="card">
        <div className="row between">
          <h2>{t.stepsTitle}</h2>
          <span className="soft small" data-testid="guide-progress">
            {steps.filter((s) => s.done).length} / {steps.length} {t.done}
          </span>
        </div>
        <ol className="steps">
          {steps.map((s, i) => (
            <li key={s.title} data-done={s.done} data-testid="guide-step">
              <span className="step-no" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <h3>
                  {s.title} {s.done && <span className="badge badge-paid">{t.done}</span>}
                </h3>
                <p className="soft small">{s.body}</p>
              </div>
              <Link href={s.href} className={i === next ? 'btn btn-s' : 'btn btn-line btn-s'} aria-label={`${t.go}: ${s.title}`}>
                {t.go} →
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <section className="card" id="preview">
        <h2>{t.preview.title}</h2>
        <div className="peek">
          <ul className="tips">
            {t.preview.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
          {/* The look of the client page. The buttons are drawn, not real: there is no invoice behind them. */}
          <figure className="peek-screen" data-testid="guide-preview">
            <figcaption className="small soft">{t.preview.note}</figcaption>
            <div className="peek-card">
              <strong>{workspace.name}</strong>
              <p className="small soft">
                {d.sample.clientName} {p.to}
              </p>
              <p className="due-label">{p.total}</p>
              <p className="peek-amount">{formatWon(SAMPLE_TOTAL)}</p>
              <p className="small">
                {p.due} {locale === 'ko' ? koreanDate(due) : due}
              </p>
            </div>
            <div className="peek-card">
              <p className="small soft">{p.account}</p>
              <p className="peek-account">{account}</p>
              <span className="btn btn-s">{p.copyAccount}</span>
            </div>
            <div className="peek-card">
              <p>{p.taxTitle}</p>
              <span className="btn btn-line btn-s">{p.taxCta}</span>
            </div>
          </figure>
        </div>
      </section>

      <section className="card">
        <h2>{t.faqTitle}</h2>
        <div className="faq">
          {t.faq.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
              {f.plans && (
                <ul>
                  {(['free', 'pro', 'business'] as const).map((plan) => (
                    <li key={plan}>
                      <strong>{d.pricing[plan].name}</strong>
                      {plan !== 'free' && ` (${formatWon(PRICES[plan])} ${d.pricing.perPass})`}: {d.pricing[plan].features.join(', ')}
                    </li>
                  ))}
                </ul>
              )}
            </details>
          ))}
        </div>
        <div className="row between faq-more">
          <p>{t.more}</p>
          <ContactButton t={d.support} copied={d.common.copied} className="btn" />
        </div>
      </section>
    </div>
  );
}
