import type { Db } from '../db';
import { AppError } from '../errors';
import { allowSignup, type Env } from '../env';
import { OAUTH_ONLY } from '../auth/password';
import type { OAuthProfile } from '../oauth/providers';
import type { UserRow } from '../types';
import { consumeInvitation, createOwner, getInvitation, getWorkspace, isSuspended, login } from './auth';

export interface OAuthSignIn {
  userId: string;
  /** Flash message for the first page: the login was attached to an existing account, or an invitation could not be used. */
  notice: '' | 'oauthLinked' | 'inviteSkipped';
}

/**
 * Finds or creates the account behind a Google or Kakao login, all in one transaction:
 * a login seen before, else the account with the same (provider-confirmed) email, else a new account,
 * which joins the inviting team or gets a workspace of its own.
 *
 * Password sign-up does not prove who owns the address, so somebody else may have registered it. The first login
 * attached to an account with a password therefore needs that password (`linkWithPassword`): `oauth_password_needed`.
 */
export function signInWithOAuth(db: Db, profile: OAuthProfile, opts: { invite?: string; confirmedUserId?: string; now?: number; env?: Env } = {}): OAuthSignIn {
  const now = opts.now ?? Date.now();
  return db.transaction((): OAuthSignIn => {
    const enter = (user: UserRow, notice: OAuthSignIn['notice'], invitedTo?: string): OAuthSignIn => {
      if (isSuspended(user, getWorkspace(db, user.workspace_id)!, now)) throw new AppError('team_suspended');
      // One account belongs to one workspace, so somebody who already has one cannot also join a team.
      return { userId: user.id, notice: invitedTo && invitedTo !== user.workspace_id ? 'inviteSkipped' : notice };
    };
    const link = (userId: string) =>
      db.prepare('INSERT INTO oauth_accounts (provider, provider_user_id, user_id, email, created_at) VALUES (?, ?, ?, ?, ?)').run(profile.provider, profile.id, userId, profile.email, now);

    const known = db.prepare('SELECT u.* FROM oauth_accounts o JOIN users u ON u.id = o.user_id WHERE o.provider = ? AND o.provider_user_id = ?').get(profile.provider, profile.id) as UserRow | undefined;
    if (known) return enter(known, '', opts.invite && getInvitation(db, opts.invite, now)?.workspace.id);

    const invite = opts.invite ? getInvitation(db, opts.invite, now) : null;
    if (opts.invite && !invite) throw new AppError('invite_invalid');
    if (invite && invite.email !== profile.email) throw new AppError('invite_email_mismatch');

    const sameEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(profile.email) as UserRow | undefined;
    if (sameEmail) {
      const result = enter(sameEmail, 'oauthLinked', invite?.workspace.id);
      const proven = sameEmail.password_hash === OAUTH_ONLY || sameEmail.id === opts.confirmedUserId || db.prepare('SELECT 1 FROM oauth_accounts WHERE user_id = ?').get(sameEmail.id);
      if (!proven) throw new AppError('oauth_password_needed');
      link(sameEmail.id);
      return result;
    }

    const user = { email: profile.email, name: profile.name || profile.email.split('@')[0]!.slice(0, 60), passwordHash: OAUTH_ONLY };
    if (!invite && !allowSignup(opts.env)) throw new AppError('signup_disabled');
    const userId = invite ? consumeInvitation(db, opts.invite!, invite, user, now) : createOwner(db, profile.name ? `${profile.name}의 사업장` : '내 사업장', user, now).userId;
    link(userId);
    return { userId, notice: '' };
  }).immediate();
}

/** Attaches the login to the account with the same email once its password has been given. */
export async function linkWithPassword(db: Db, profile: OAuthProfile, password: unknown, opts: { invite?: string } = {}): Promise<OAuthSignIn> {
  const user = await login(db, profile.email, password);
  return signInWithOAuth(db, profile, { ...opts, confirmedUserId: user.id });
}
