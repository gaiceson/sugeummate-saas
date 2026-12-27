import { Checkout, PaymentReturn, PlanCards, type TierOption } from '@/components/Billing';
import { ErrorText, Flash, param, type SearchParams } from '@/components/Flash';
import { BusinessInfo, LegalLinks } from '@/components/SiteChrome';
import { requireAuth } from '@/lib/auth/current';
import { listPayments, TIER_NAME } from '@/lib/billing/service';
import { kstDate, kstDateTime } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { billingMode, easyPayProviders } from '@/lib/env';
import { getI18n } from '@/lib/i18n/server';
import { effectivePlan, PRICES, type Tier } from '@/lib/plans';
import { formatWon } from '@/lib/tax';

export default async function BillingPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { user, workspace } = await requireAuth();
  const { d } = await getI18n();
  const t = d.billing;
  const params = await searchParams;
  const plan = effectivePlan(workspace);
  const mode = billingMode();
  const owner = user.role === 'owner';
  const payments = owner ? listPayments(getDb(), workspace.id) : [];
  const returned = owner && mode !== 'off' ? param(params, 'paymentId') : '';
  const failed = returned && param(params, 'code') ? param(params, 'message').slice(0, 200) || t.canceled : '';
  // Back from a mobile payment: confirm it first, with nothing to pay twice meanwhile.
  const confirming = returned !== '' && !failed;
  const options = (['pro', 'business'] as Tier[]).map((tier): TierOption => ({ tier, name: TIER_NAME[tier], price: formatWon(PRICES[tier]), action: plan === tier ? 'extend' : plan === 'business' ? 'blocked' : 'buy' }));

  return (
    <div className="stack">
      <h1>{t.title}</h1>
      <Flash d={d} params={params} />
      {failed && <ErrorText>{failed}</ErrorText>}

      <section className="card">
        <dl className="kv">
          <dt>{t.now}</dt>
          <dd>
            <strong data-testid="current-plan">{d.pricing[plan].name}</strong>
          </dd>
          <dt>{t.expires}</dt>
          <dd className="num" data-testid="plan-expires">
            {plan === 'free' ? t.noExpiry : kstDateTime(workspace.plan_expires_at!)}
          </dd>
        </dl>
      </section>

      {!owner ? (
        <p className="notice">{t.ownerOnly}</p>
      ) : mode === 'off' ? (
        <p className="notice" data-testid="billing-off">
          {t.off}
        </p>
      ) : (
        mode === 'mock' && <p className="notice">{t.mock}</p>
      )}
      {owner && mode !== 'off' && !confirming ? (
        <Checkout d={d} current={plan} options={options} easyPay={easyPayProviders()} email={user.email} />
      ) : (
        <>
          {confirming && <PaymentReturn d={d} paymentId={returned} />}
          <PlanCards d={d} current={plan} />
        </>
      )}

      <section className="card">
        <div className="small soft stack-s">
          <p>{t.passNote}</p>
          <p>{t.convertNote}</p>
          <p>{t.agree}</p>
          <LegalLinks d={d} />
        </div>
      </section>

      {owner && (
        <section className="card">
          <h2>{t.history}</h2>
          {payments.length === 0 ? (
            <p className="soft">{t.empty}</p>
          ) : (
            <div className="table-wrap">
              <table className="pays" data-testid="payments">
                <thead>
                  <tr>
                    <th>{t.date}</th>
                    <th>{t.product}</th>
                    <th>{t.period}</th>
                    <th className="right">{t.amount}</th>
                    <th>{t.state}</th>
                    <th>{t.orderNo}</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.payment_id}>
                      <td className="num">{kstDateTime(p.created_at)}</td>
                      <td>{TIER_NAME[p.tier]}</td>
                      <td className="num" data-label={t.period}>
                        {p.period === 'merged' ? t.merged : p.period ? `${kstDate(p.period.start)} ~ ${kstDate(p.period.end)}` : '-'}
                      </td>
                      <td className="num right">{formatWon(p.amount)}</td>
                      <td>
                        <span className={`badge badge-${p.status}`}>{t.status[p.status]}</span>
                      </td>
                      <td className="num small soft">{p.payment_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <div className="small soft">
        <BusinessInfo d={d} />
      </div>
    </div>
  );
}
