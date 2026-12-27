import { getAppUrl } from '../env';
import type { ErrorCode } from '../errors';
import type { OAuthProvider } from './providers';

/** The Redirect URI to register in the Google and Kakao consoles. */
export function callbackUrl(provider: OAuthProvider): string {
  return `${getAppUrl()}/api/auth/oauth/${provider}/callback`;
}

/** The login page with an error. It keeps the invitation and destination, so that trying again still leads there. */
export function loginError(code: ErrorCode, keep: { next?: string; invite?: string } | null = null): string {
  const query = new URLSearchParams({ error: code, ...(keep?.next && keep.next !== '/dashboard' && { next: keep.next }), ...(keep?.invite && { invite: keep.invite }) });
  return `/login?${query}`;
}

/** `path` with `?ok=<notice>` for dashboard pages, which are the ones that show it. */
export function withNotice(path: string, notice: string): string {
  const url = new URL(path, 'http://x');
  if (notice && /^\/dashboard(\/|$)/.test(url.pathname)) url.searchParams.set('ok', notice);
  return url.pathname + url.search;
}
