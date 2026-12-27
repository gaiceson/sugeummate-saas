import { cookieHeader } from '@/lib/auth/cookie';
import { getDb } from '@/lib/db';
import { found, jsonError } from '@/lib/http';
import { authorizeUrl, oauthConfig } from '@/lib/oauth/providers';
import { beginOAuth, OAUTH_COOKIE, OAUTH_COOKIE_PATH, OAUTH_TTL_MS } from '@/lib/oauth/state';
import { callbackUrl, loginError } from '@/lib/oauth/url';
import { clientIp, hit } from '@/lib/rate-limit';
import { getSecret } from '@/lib/tokens';

/** Sends the browser to Google or Kakao. `?next=` is where to land afterwards, `?invite=` a team invitation to accept. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }): Promise<Response> {
  const config = oauthConfig((await params).provider);
  if (!config) return jsonError('not_found', 404);
  const db = getDb();
  const query = new URL(req.url).searchParams;
  const { attempt, challenge, cookie } = beginOAuth(getSecret(db), config.provider, { next: query.get('next'), invite: query.get('invite') });
  if (!hit(db, 'oauthIp', clientIp(req.headers)).ok) return found(loginError('rate_limited', attempt));
  return found(authorizeUrl(config, { redirectUri: callbackUrl(config.provider), state: attempt.state, challenge }), [cookieHeader(OAUTH_COOKIE, cookie, { maxAge: OAUTH_TTL_MS / 1000, path: OAUTH_COOKIE_PATH })]);
}
