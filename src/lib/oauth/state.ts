import { createHash, createHmac, randomBytes } from 'node:crypto';
import { safeNextPath } from '../i18n';
import { safeEqual } from '../tokens';
import type { OAuthProvider } from './providers';

export const OAUTH_COOKIE = 'sm_oauth';
export const OAUTH_COOKIE_PATH = '/api/auth/oauth';
export const OAUTH_TTL_MS = 10 * 60_000;

export interface OAuthState {
  provider: OAuthProvider;
  state: string;
  verifier: string;
  next: string;
  invite: string;
  expires: number;
}

const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(`oauth:${payload}`).digest('base64url');

/** Where to go afterwards: a page of this site, or the dashboard. Capped so that the cookie stays under 4 KB. */
export function nextPath(raw: string | null): string {
  const path = safeNextPath(raw, '/dashboard');
  return path.length > 500 ? '/dashboard' : path;
}

/** A login attempt and the signed cookie value that ties it to this browser. */
export function beginOAuth(secret: string, provider: OAuthProvider, o: { next: string | null; invite: string | null }, now: number = Date.now()): { attempt: OAuthState; challenge: string; cookie: string } {
  const attempt: OAuthState = {
    provider,
    state: randomBytes(32).toString('base64url'),
    verifier: randomBytes(32).toString('base64url'),
    next: nextPath(o.next),
    invite: /^[A-Za-z0-9_-]{1,200}$/.test(o.invite ?? '') ? o.invite! : '',
    expires: now + OAUTH_TTL_MS,
  };
  const payload = Buffer.from(JSON.stringify(attempt)).toString('base64url');
  return { attempt, challenge: createHash('sha256').update(attempt.verifier).digest('base64url'), cookie: `${payload}.${sign(secret, payload)}` };
}

/** The attempt behind a callback, or null when the cookie is missing, altered, expired or belongs to another `state` or provider. */
export function verifyOAuth(secret: string, cookie: string | undefined, provider: OAuthProvider, state: string | null, now: number = Date.now()): OAuthState | null {
  const [payload, mac, ...rest] = (cookie ?? '').split('.');
  if (!payload || !mac || rest.length || !state || !safeEqual(mac, sign(secret, payload))) return null;
  const attempt = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as OAuthState;
  return attempt.provider === provider && attempt.expires > now && safeEqual(attempt.state, state) ? attempt : null;
}
