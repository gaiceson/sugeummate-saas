import { createHash, createHmac, randomBytes } from 'node:crypto';
import { safeNextPath } from '../i18n';
import { safeEqual } from '../tokens';
import type { OAuthProfile, OAuthProvider } from './providers';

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

type Purpose = 'oauth' | 'oauth-link';
const sign = (secret: string, purpose: Purpose, payload: string) => createHmac('sha256', secret).update(`${purpose}:${payload}`).digest('base64url');

/** Signed, not encrypted: it only ever holds what this browser's own user may know. */
function seal<T extends { expires: number }>(secret: string, purpose: Purpose, data: T): string {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${sign(secret, purpose, payload)}`;
}

function open<T extends { expires: number }>(secret: string, purpose: Purpose, cookie: string | undefined, now: number): T | null {
  const [payload, mac, ...rest] = (cookie ?? '').split('.');
  if (!payload || !mac || rest.length || !safeEqual(mac, sign(secret, purpose, payload))) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T;
  return data.expires > now ? data : null;
}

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
  return { attempt, challenge: createHash('sha256').update(attempt.verifier).digest('base64url'), cookie: seal(secret, 'oauth', attempt) };
}

/** The attempt behind a callback, or null when the cookie is missing, altered, expired or belongs to another `state` or provider. */
export function verifyOAuth(secret: string, cookie: string | undefined, provider: OAuthProvider, state: string | null, now: number = Date.now()): OAuthState | null {
  const attempt = open<OAuthState>(secret, 'oauth', cookie, now);
  return attempt && state && attempt.provider === provider && safeEqual(attempt.state, state) ? attempt : null;
}

export const LINK_COOKIE = 'sm_oauth_link';
export const LINK_PATH = '/login/link';

/** A finished Google/Kakao login waiting for the password of the account it is about to be attached to. */
export interface PendingLink {
  /** Sent along with the form, so that a page left open cannot confirm a login started later in another tab. */
  id: string;
  profile: OAuthProfile;
  next: string;
  invite: string;
  expires: number;
}

export function sealLink(secret: string, link: Omit<PendingLink, 'id' | 'expires'>, now: number = Date.now()): string {
  return seal(secret, 'oauth-link', { ...link, id: randomBytes(16).toString('base64url'), expires: now + OAUTH_TTL_MS });
}

export function openLink(secret: string, cookie: string | undefined, now: number = Date.now()): PendingLink | null {
  return open<PendingLink>(secret, 'oauth-link', cookie, now);
}
