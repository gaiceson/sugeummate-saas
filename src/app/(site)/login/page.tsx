import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { loginAction } from '@/app/actions';
import { Flash, type SearchParams } from '@/components/Flash';
import { getAuth } from '@/lib/auth/current';
import { getI18n } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).d.auth.loginTitle };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  if (await getAuth()) redirect('/dashboard');
  const { d } = await getI18n();
  const t = d.auth;
  return (
    <div className="auth card">
      <h1>{t.loginTitle}</h1>
      <form action={loginAction}>
        <Flash d={d} params={await searchParams} />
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
