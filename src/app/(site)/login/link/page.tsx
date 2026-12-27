import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { linkOAuthAction } from '@/app/actions';
import { Flash, type SearchParams } from '@/components/Flash';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { LINK_COOKIE, openLink } from '@/lib/oauth/state';
import { loginError } from '@/lib/oauth/url';
import { getSecret } from '@/lib/tokens';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).d.auth.linkTitle, robots: { index: false, follow: false } };
}

/** After a first Google/Kakao login whose email already has a password account: prove that the account is yours. */
export default async function LinkPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const link = openLink(getSecret(getDb()), (await cookies()).get(LINK_COOKIE)?.value);
  if (!link) redirect(loginError('oauth_failed'));
  const { d } = await getI18n();
  const t = d.auth;
  return (
    <div className="auth card">
      <h1>{t.linkTitle}</h1>
      <Flash d={d} params={await searchParams} />
      <p style={{ marginTop: 16 }}>{t.linkBody[link.profile.provider]}</p>
      <form action={linkOAuthAction}>
        <input type="hidden" name="attempt" value={link.id} />
        <div>
          <label htmlFor="email">{t.email}</label>
          <input id="email" type="email" value={link.profile.email} readOnly autoComplete="username" />
        </div>
        <div>
          <label htmlFor="password">{t.password}</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={200} />
        </div>
        <button className="btn btn-wide">{t.linkCta}</button>
        <p className="hint">{t.linkHint}</p>
      </form>
      <p className="small soft">
        <Link href="/login">{t.linkBack}</Link>
      </p>
    </div>
  );
}
