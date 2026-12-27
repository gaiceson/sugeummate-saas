import 'server-only';
import { cookies } from 'next/headers';
import type { Locale } from '../types';
import { getDict, LOCALE_COOKIE, toLocale, type Dict } from './index';

/** Korean unless the visitor switched to English. */
export async function getI18n(): Promise<{ locale: Locale; d: Dict }> {
  const locale = toLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return { locale, d: getDict(locale) };
}
