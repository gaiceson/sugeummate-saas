import { Checkout, PaymentReturn, Recheck, type TierOption } from '@/components/Billing';
import { ErrorText, Flash, param, type SearchParams } from '@/components/Flash';
import { BusinessInfo, LegalLinks } from '@/components/SiteChrome';
import { requireAuth } from '@/lib/auth/current';
import { listPayments, TIER_NAME } from '@/lib/billing/service';
import { kstDateTime } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { billingMode, easyPayProviders } from '@/lib/env';
import { getI18n } from '@/lib/i18n/server';
import { effectivePlan, PRICES, type Plan, type Tier } from '@/lib/plans';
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

      <div className="plans" style={{ marginTop: 0 }}>
        {(['free', 'pro', 'business'] as Plan[]).map((p) => (
          <section key={p} className={p === plan ? 'card plan plan-on' : 'card plan'}>
            <div className="row between">
              <h2>{d.pricing[p].name}</h2>
              {p === plan && <span className="badge badge-paid">{d.pricing.current}</span>}
            </div>
            <p className="price">
              {p === 'free' ? '0원' : formatWon(PRICES[p])} {p !== 'free' && <small>{d.pricing.perPass}</small>}
            </p>
            <ul>
              {d.pricing[p].features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <section className="card stack">
        {!owner ? (
          <p>{t.ownerOnly}</p>
        ) : mode === 'off' ? (
          <p className="notice" data-testid="billing-off">
            {t.off}
          </p>
        ) : (
          <>
            {mode === 'mock' && <p className="notice">{t.mock}</p>}
            {returned && !failed ? <PaymentReturn d={d} paymentId={returned} /> : <Checkout d={d} options={options} easyPay={easyPayProviders()} email={user.email} />}
          </>
        )}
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
              <table data-testid="payments">
                <thead>
                  <tr>
                    <th>{t.date}</th>
                    <th>{t.product}</th>
                    <th className="right">{t.amount}</th>
                    <th>{t.state}</th>
                    <th>{t.orderNo}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.payment_id}>
                      <td className="num">{kstDateTime(p.created_at)}</td>
                      <td>{TIER_NAME[p.tier]}</td>
                      <td className="num right">{formatWon(p.amount)}</td>
                      <td>
                        <span className={`badge badge-${p.status}`}>{t.status[p.status]}</span>
                      </td>
                      <td className="small soft">{p.payment_id}</td>
                      <td>{mode !== 'off' && (p.status === 'pending' || p.status === 'failed') && <Recheck d={d} paymentId={p.payment_id} />}</td>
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
