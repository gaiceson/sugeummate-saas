import { getI18n } from '@/lib/i18n/server';
import { LEGAL, LEGAL_UPDATED, type LegalDoc } from '@/lib/legal';
import { BusinessInfo } from './SiteChrome';

export async function LegalPage({ doc }: { doc: LegalDoc }) {
  const { d } = await getI18n();
  const content = LEGAL[doc];
  return (
    <article className="narrow legal">
      {d.legal.koreanOnly && <p className="soft small">{d.legal.koreanOnly}</p>}
      <div lang="ko">
        <h1>{content.title}</h1>
        <p className="soft small">
          {d.legal.updated}: {LEGAL_UPDATED}
        </p>
        <p style={{ marginTop: 16 }}>{content.intro}</p>
        {content.sections.map((s) => (
          <section key={s.heading}>
            <h2>{s.heading}</h2>
            {s.body.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </section>
        ))}
      </div>
      <section>
        <h2>{d.legal.business}</h2>
        <BusinessInfo d={d} />
      </section>
    </article>
  );
}
