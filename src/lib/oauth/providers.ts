import { AppError } from '../errors';
import { oauthMockUrl, secretEnv, type Env } from '../env';
import { normalizeEmail } from '../validate';

export const OAUTH_PROVIDERS = ['google', 'kakao'] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export interface OAuthConfig {
  provider: OAuthProvider;
  clientId: string;
  /** Empty for a Kakao app whose Client Secret is switched off. */
  clientSecret: string;
  scope: string;
  authorizeUrl: string;
  tokenUrl: string;
  profileUrl: string;
}

export interface OAuthProfile {
  provider: OAuthProvider;
  id: string;
  /** Lower-cased, and confirmed by the provider to belong to this person. */
  email: string;
  name: string;
}

const ENDPOINTS: Record<OAuthProvider, Pick<OAuthConfig, 'scope' | 'authorizeUrl' | 'tokenUrl' | 'profileUrl'>> = {
  google: {
    scope: 'openid email profile',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    profileUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
  },
  kakao: {
    // Kakao separates scopes with commas.
    scope: 'profile_nickname,account_email',
    authorizeUrl: 'https://kauth.kakao.com/oauth/authorize',
    tokenUrl: 'https://kauth.kakao.com/oauth/token',
    profileUrl: 'https://kapi.kakao.com/v2/user/me',
  },
};

/** Null for an unknown provider and for one that is not set up. */
export function oauthConfig(provider: string, env: Env = process.env): OAuthConfig | null {
  if (!(OAUTH_PROVIDERS as readonly string[]).includes(provider)) return null;
  const p = provider as OAuthProvider;
  const prefix = p.toUpperCase();
  const clientId = secretEnv(`${prefix}_CLIENT_ID`, env);
  const clientSecret = secretEnv(`${prefix}_CLIENT_SECRET`, env);
  if (!clientId || (p === 'google' && !clientSecret)) return null;
  const mock = oauthMockUrl(env);
  const urls = mock ? { authorizeUrl: `${mock}/${p}/authorize`, tokenUrl: `${mock}/${p}/token`, profileUrl: `${mock}/${p}/profile` } : {};
  return { provider: p, clientId, clientSecret, ...ENDPOINTS[p], ...urls };
}

export function enabledProviders(env: Env = process.env): OAuthProvider[] {
  return OAUTH_PROVIDERS.filter((p) => oauthConfig(p, env));
}

export function authorizeUrl(c: OAuthConfig, o: { redirectUri: string; state: string; challenge: string }): string {
  const url = new URL(c.authorizeUrl);
  url.search = new URLSearchParams({ response_type: 'code', client_id: c.clientId, redirect_uri: o.redirectUri, scope: c.scope, state: o.state, code_challenge: o.challenge, code_challenge_method: 'S256' }).toString();
  return url.toString();
}

async function requestJson(what: string, http: typeof fetch, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  try {
    const res = await http(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json: unknown = await res.json();
    if (!json || typeof json !== 'object') throw new Error('not an object');
    return json as Record<string, unknown>;
  } catch (e) {
    // Never the response body: it can hold a token or personal data.
    console.error(`[sugeummate:oauth] ${what} failed: ${e instanceof Error ? e.message : 'error'}`);
    throw new AppError('oauth_failed');
  }
}

const object = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** The person's id, confirmed email and name from the provider's profile response. Refuses unconfirmed addresses. */
export function parseProfile(provider: OAuthProvider, raw: Record<string, unknown>): OAuthProfile {
  const account = object(raw.kakao_account);
  const [id, email, name] = provider === 'google' ? [raw.sub, raw.email, raw.name] : [raw.id, account.email, object(account.profile).nickname];
  const validId = typeof id === 'string' ? /^[\x21-\x7e]{1,255}$/.test(id) : Number.isSafeInteger(id);
  if (!validId) throw new AppError('oauth_failed');
  if (provider === 'google') {
    if (!email || raw.email_verified !== true) throw new AppError('oauth_unverified');
    // is_email_valid is false once another Kakao account has taken the address over.
  } else if (!email || account.is_email_verified !== true || account.is_email_valid === false) throw new AppError('oauth_email_required');
  return { provider, id: String(id), email: normalizeEmail(email), name: typeof name === 'string' ? [...name.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()].slice(0, 30).join('') : '' };
}

export async function fetchProfile(c: OAuthConfig, o: { code: string; verifier: string; redirectUri: string }, http: typeof fetch = fetch): Promise<OAuthProfile> {
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: c.clientId, redirect_uri: o.redirectUri, code: o.code, code_verifier: o.verifier });
  if (c.clientSecret) body.set('client_secret', c.clientSecret);
  const token = await requestJson(`${c.provider} token`, http, c.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', Accept: 'application/json' }, body: body.toString() });
  if (typeof token.access_token !== 'string' || !token.access_token) throw new AppError('oauth_failed');
  return parseProfile(c.provider, await requestJson(`${c.provider} profile`, http, c.profileUrl, { headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' } }));
}
