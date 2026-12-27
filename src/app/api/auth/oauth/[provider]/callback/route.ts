import { cookieHeader, readCookie, SESSION_COOKIE } from '@/lib/auth/cookie';
import { getDb } from '@/lib/db';
import { attempt } from '@/lib/errors';
import { found, jsonError } from '@/lib/http';
import { fetchProfile, oauthConfig, type OAuthProfile } from '@/lib/oauth/providers';
import { LINK_COOKIE, LINK_PATH, OAUTH_COOKIE, OAUTH_COOKIE_PATH, OAUTH_TTL_MS, sealLink, verifyOAuth } from '@/lib/oauth/state';
import { callbackUrl, loginError, withNotice } from '@/lib/oauth/url';
import { clientIp, hit } from '@/lib/rate-limit';
import { createSession, SESSION_TTL_MS } from '@/lib/services/auth';
import { signInWithOAuth } from '@/lib/services/oauth';
import { getSecret } from '@/lib/tokens';

/** Google or Kakao sends the browser back here with a one-time code. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }): Promise<Response> {
  const config = oauthConfig((await params).provider);
  if (!config) return jsonError('not_found', 404);
  const db = getDb();
  // Whatever happens next, this attempt cannot be used again.
  const spent = cookieHeader(OAUTH_COOKIE, '', { maxAge: 0, path: OAUTH_COOKIE_PATH });
  const query = new URL(req.url).searchParams;
  const login = verifyOAuth(getSecret(db), readCookie(req, OAUTH_COOKIE), config.provider, query.get('state'));
  if (!hit(db, 'oauthIp', clientIp(req.headers)).ok) return found(loginError('rate_limited', login), [spent]);
  const code = query.get('code');
  if (!login || query.has('error') || !code) return found(loginError('oauth_failed', login), [spent]);

  let profile: OAuthProfile | undefined;
  const res = await attempt(async () => {
    profile = await fetchProfile(config, { code, verifier: login.verifier, redirectUri: callbackUrl(config.provider) });
    return signInWithOAuth(db, profile, { invite: login.invite });
  });
  if (!res.ok && res.code === 'oauth_password_needed' && profile) {
    const pending = sealLink(getSecret(db), { profile, next: login.next, invite: login.invite });
    return found(LINK_PATH, [spent, cookieHeader(LINK_COOKIE, pending, { maxAge: OAUTH_TTL_MS / 1000, path: LINK_PATH })]);
  }
  if (!res.ok) return found(res.code.startsWith('invite_') ? `/invite/${login.invite}?error=${res.code}` : loginError(res.code, login), [spent]);
  const session = createSession(db, res.value.userId).token;
  return found(withNotice(login.next, res.value.notice), [spent, cookieHeader(SESSION_COOKIE, session, { maxAge: SESSION_TTL_MS / 1000 })]);
}
