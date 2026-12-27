import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { loginAction } from '@/app/actions';
import { Flash, param, type SearchParams } from '@/components/Flash';
import { OAuthButtons } from '@/components/OAuthButtons';
import { getAuth } from '@/lib/auth/current';
import { getI18n } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).d.auth.loginTitle };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  if (await getAuth()) redirect('/dashboard');
  const { d } = await getI18n();
  const t = d.auth;
  const query = await searchParams;
  return (
    <div className="auth card">
      <h1>{t.loginTitle}</h1>
      <Flash d={d} params={query} />
      <OAuthButtons d={d} next={param(query, 'next')} invite={param(query, 'invite')} />
      <form action={loginAction}>
        <div>
          <label htmlFor="email">{t.email}</label>
          <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} />
        </div>
        <div>
          <label htmlFor="password">{t.password}</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={200} />
        </div>
        <button className="btn btn-wide">{t.loginCta}</button>
      </form>
      <p className="small soft">
        {t.noAccount} <Link href="/signup">{d.nav.signup}</Link>
      </p>
    </div>
  );
}
