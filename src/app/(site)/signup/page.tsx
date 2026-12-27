import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { signupAction } from '@/app/actions';
import { Flash, param, type SearchParams } from '@/components/Flash';
import { OAuthButtons } from '@/components/OAuthButtons';
import { getAuth } from '@/lib/auth/current';
import { allowSignup } from '@/lib/env';
import { getI18n } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).d.auth.signupTitle };
}

export default async function SignupPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  if (await getAuth()) redirect('/dashboard');
  const { d } = await getI18n();
  const t = d.auth;
  const query = await searchParams;
  return (
    <div className="auth card">
      <h1>{t.signupTitle}</h1>
      <Flash d={d} params={query} />
      {allowSignup() && <OAuthButtons d={d} next={param(query, 'next')} />}
      {allowSignup() ? (
        <form action={signupAction}>
          <div>
            <label htmlFor="workspaceName">{t.workspace}</label>
            <input id="workspaceName" name="workspaceName" autoComplete="organization" required maxLength={100} />
          </div>
          <div>
            <label htmlFor="name">{t.name}</label>
            <input id="name" name="name" autoComplete="name" required maxLength={60} />
          </div>
          <div>
            <label htmlFor="email">{t.email}</label>
            <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} />
          </div>
          <div>
            <label htmlFor="password">{t.password}</label>
            <input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={200} aria-describedby="pw-hint" />
            <p className="hint" id="pw-hint">
              {t.passwordHint}
            </p>
          </div>
          <button className="btn btn-wide">{t.signupCta}</button>
          <p className="hint">{t.agree}</p>
        </form>
      ) : (
        <p className="notice" style={{ marginBlock: 20 }}>
          {t.closed}
        </p>
      )}
      <p className="small soft">
        {t.hasAccount} <Link href="/login">{d.nav.login}</Link>
      </p>
    </div>
  );
}
