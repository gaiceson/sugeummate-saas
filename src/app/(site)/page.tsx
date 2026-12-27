import Link from 'next/link';
import { getI18n } from '@/lib/i18n/server';
import { PRICES, type Plan } from '@/lib/plans';
import { formatWon } from '@/lib/tax';

const BADGES = ['paid', 'overdue', 'payment_reported', 'viewed'];

/** An amount written the way a paper ledger takes it: one digit per ruled box. */
function Digits({ value = '' }: { value?: string }) {
  return (
    <>
      <span className="sr">{Number(value).toLocaleString('ko-KR')}</span>
      <span className="digits" aria-hidden="true">
        {[...value.padStart(7)].map((c, i) => (
          <i key={i}>{c.trim()}</i>
        ))}
      </span>
    </>
  );
}

export default async function LandingPage() {
  const { d } = await getI18n();
  const l = d.landing;
  return (
    <>
      <div className="cover">
        <div className="wrap hero">
          <div>
            <h1>{l.title}</h1>
            <p className="lead">{l.sub}</p>
            <div className="row">
              <Link href="/signup" className="btn btn-l btn-paper">
                {l.cta}
              </Link>
              <Link href="/#pricing" className="btn btn-l btn-ghost">
                {l.ctaSub}
              </Link>
            </div>
            <p className="small" style={{ marginTop: 14 }}>
              {l.note}
            </p>
          </div>
          <div className="book">
            <div className="book-head">
              <strong>{l.book.title}</strong>
              <span>{l.book.asOf}</span>
            </div>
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
                    <td className="right">
                      <Digits value={amount} />
                    </td>
                    <td>
                      <span className={`badge badge-${BADGES[i]}`}>{state}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>{l.book.total}</td>
                  <td className="right">
                    <Digits value={l.book.sum} />
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>

      <section className="wrap section story" id="features">
        <div className="story-head">
          <h2>{l.featuresTitle}</h2>
          <p className="soft">{l.featuresSub}</p>
        </div>
        <ol className="log">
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
        <div className="tariff">
          {(['free', 'pro', 'business'] as Plan[]).map((plan) => {
            const p = d.pricing[plan];
            return (
              <div className="tariff-row" key={plan}>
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
