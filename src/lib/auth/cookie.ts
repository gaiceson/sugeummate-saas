import { getAppUrl } from '../env';

export const SESSION_COOKIE = 'sm_session';

/** Set-Cookie value for a route handler. httpOnly and SameSite=Lax always, Secure whenever the site is on https. `maxAge` 0 deletes. */
export function cookieHeader(name: string, value: string, opts: { maxAge: number; path?: string }): string {
  return [`${name}=${value}`, `Path=${opts.path ?? '/'}`, `Max-Age=${Math.floor(opts.maxAge)}`, 'HttpOnly', 'SameSite=Lax', ...(getAppUrl().startsWith('https://') ? ['Secure'] : [])].join('; ');
}

/** Value of a cookie holding only cookie-safe characters. */
export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}
