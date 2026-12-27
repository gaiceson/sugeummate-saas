import { LOCALE_COOKIE, safeNextPath, toLocale } from '@/lib/i18n';
import { seeOther } from '@/lib/http';

export function GET(req: Request): Response {
  const params = new URL(req.url).searchParams;
  // URL() percent-encodes whatever a Location header may not carry.
  const next = new URL(safeNextPath(params.get('next')), 'http://x');
  const res = seeOther(next.pathname + next.search);
  res.headers.append('Set-Cookie', `${LOCALE_COOKIE}=${toLocale(params.get('l'))}; Path=/; Max-Age=31536000; SameSite=Lax`);
  return res;
}
