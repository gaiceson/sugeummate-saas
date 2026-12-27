import Link from 'next/link';
import { getI18n } from '@/lib/i18n/server';
import { PRICES, type Plan } from '@/lib/plans';
import { formatWon } from '@/lib/tax';

const BADGES = ['paid', 'payment_reported', 'viewed', 'overdue'];

export default async function LandingPage() {
  const { d } = await getI18n();
  const l = d.landing;
  return (
    <>
      <div className="wrap hero">
        <div>
          <p className="eyebrow">{l.eyebrow}</p>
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
          <p className="soft small" style={{ marginTop: 14 }}>
            {l.note}
          </p>
        </div>
        <div className="book">
          <div className="book-head">{l.book.title}</div>
          <table>
            <thead>
              <tr>
                <th>{l.book.date}</th>
                <th>{l.book.client}</th>
                <th className="right">{l.book.amount}</th>
                <th>{l.book.state}</th>
              </tr>
            </thead>
            <tbody>
              {l.book.rows.map(([date, client, amount, state], i) => (
                <tr key={client}>
                  <td className="num">{date}</td>
                  <td>{client}</td>
                  <td className="num right">{amount}</td>
                  <td>
                    <span className={`badge badge-${BADGES[i]}`}>{state}</span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>{l.book.total}</td>
                <td colSpan={2} className="num right">
                  {l.book.sum}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <section className="wrap section" id="features">
        <h2>{l.featuresTitle}</h2>
        <div className="features">
          {l.features.map((f) => (
            <div key={f.t}>
              <h3>{f.t}</h3>
              <p>{f.b}</p>
            </div>
          ))}
        </div>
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
              <div className="card plan" key={plan}>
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
