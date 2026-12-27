import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Actor } from '../activity';
import { getDb } from '../db';
import { getAppUrl } from '../env';
import { clientIp } from '../rate-limit';
import { getSessionContext, SESSION_TTL_MS } from '../services/auth';
import type { AuthContext } from '../types';
import { SESSION_COOKIE } from './cookie';

export { SESSION_COOKIE };

/** The logged-in user and their workspace, or null. Deduplicated per request. */
export const getAuth = cache(async (): Promise<AuthContext | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return getSessionContext(getDb(), token);
});

export async function requireAuth(): Promise<AuthContext> {
  return (await getAuth()) ?? redirect('/login');
}

export async function setSessionCookie(token: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: getAppUrl().startsWith('https://'), path: '/', maxAge: Math.floor(SESSION_TTL_MS / 1000) });
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function requestIp(): Promise<string> {
  return clientIp(await headers());
}

export async function actorOf(ctx: AuthContext): Promise<Actor> {
  return { label: ctx.user.email, ip: await requestIp() };
}
