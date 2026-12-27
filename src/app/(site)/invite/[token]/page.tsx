import type { Metadata } from 'next';
import { acceptInviteAction } from '@/app/actions';
import { Flash, type SearchParams } from '@/components/Flash';
import { OAuthButtons } from '@/components/OAuthButtons';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { getInvitation } from '@/lib/services/auth';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).d.auth.inviteTitle };
}

export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<SearchParams> }) {
  const { token } = await params;
  const { d } = await getI18n();
  const t = d.auth;
  const invite = getInvitation(getDb(), token);
  return (
    <div className="auth card">
      <h1>{t.inviteTitle}</h1>
      {invite && (
        <>
          <Flash d={d} params={await searchParams} />
          <p style={{ marginTop: 16 }}>
            <strong>{invite.workspace.name}</strong>
            {t.inviteBody}
          </p>
          <OAuthButtons d={d} invite={token} />
        </>
      )}
      {invite ? (
        <form action={acceptInviteAction}>
          <input type="hidden" name="token" value={token} />
          <div>
            <label htmlFor="email">{t.email}</label>
            <input id="email" type="email" value={invite.email} readOnly autoComplete="username" />
          </div>
          <div>
            <label htmlFor="name">{t.name}</label>
            <input id="name" name="name" autoComplete="name" required maxLength={60} />
          </div>
          <div>
            <label htmlFor="password">{t.password}</label>
            <input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={200} />
            <p className="hint">{t.passwordHint}</p>
          </div>
          <button className="btn btn-wide">{t.inviteCta}</button>
        </form>
      ) : (
        <p style={{ marginTop: 16 }}>{t.inviteInvalid}</p>
      )}
    </div>
  );
}
