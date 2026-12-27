import Link from 'next/link';
import { getI18n } from '@/lib/i18n/server';
import { PRICES, type Plan } from '@/lib/plans';
import { formatWon } from '@/lib/tax';

const TONES = ['paid', 'overdue', 'payment_reported', 'viewed'];

export default async function LandingPage() {
  const { d } = await getI18n();
  const l = d.landing;
  return (
    <>
      <div className="wrap hero">
        <div>
          <h1>{l.title}</h1>
          <p className="lead">{l.sub}</p>
          <div className="row">
            <Link href="/signup" className="btn btn-l">
              {l.cta}
            </Link>
            <Link href="/#pricing" className="btn btn-l btn-line">
              {l.ctaSub}
            </Link>
          </div>
          <p className="soft small" style={{ marginTop: 16 }}>
            {l.note}
          </p>
        </div>
        <div className="card preview">
          <div className="row between">
            <h2>{l.preview.title}</h2>
            <span className="soft small">{l.preview.asOf}</span>
          </div>
          <dl className="kpis">
            {l.preview.kpis.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <h3>{l.preview.recent}</h3>
          <ul className="recent">
            {l.preview.rows.map(([date, client, amount, state], i) => (
              <li key={client}>
                <div>
                  <strong>{client}</strong>
                  <span className="soft small num">
                    {l.preview.due} {date}
                  </span>
                </div>
                <div>
                  <strong className="num">{amount}</strong>
                  <span className={`badge badge-${TONES[i]}`}>{state}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <section className="wrap section story" id="features">
        <div className="story-head">
          <h2>{l.featuresTitle}</h2>
          <p className="soft">{l.featuresSub}</p>
        </div>
        <ol className="card log">
          {l.features.map((f) => (
            <li key={f.t}>
              <span className="when">{f.when}</span>
              <div>
                <h3>{f.t}</h3>
                <p>{f.b}</p>
                {f.ex && <p className="ex">{f.ex}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="wrap section" id="pricing">
        <h2>{l.pricingTitle}</h2>
        <p className="soft" style={{ marginTop: 8 }}>
          {l.pricingSub}
        </p>
        <div className="plans">
          {(['free', 'pro', 'business'] as Plan[]).map((plan) => {
            const p = d.pricing[plan];
            return (
              <div className={plan === 'pro' ? 'card plan plan-on' : 'card plan'} key={plan}>
                <div>
                  <h3>{p.name}</h3>
                  <p className="soft small">{p.blurb}</p>
                </div>
                <p className="price">
                  {plan === 'free' ? '0원' : formatWon(PRICES[plan])} {plan !== 'free' && <small>{d.pricing.perPass}</small>}
                </p>
                <ul>
                  {p.features.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
                <Link href="/signup" className={plan === 'pro' ? 'btn' : 'btn btn-line'}>
                  {p.name} {d.pricing.choose}
                </Link>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
