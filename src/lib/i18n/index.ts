import type { Locale } from '../types';
import { en } from './en';
import { ko, type Dict } from './ko';

export type { Dict };
export const LOCALE_COOKIE = 'sm_lang';

export function toLocale(v: unknown): Locale {
  return v === 'en' ? 'en' : 'ko';
}

export function getDict(locale: Locale): Dict {
  return locale === 'en' ? en : ko;
}

/** Only same-site absolute paths are valid redirect targets (blocks `//evil.com`, `/\evil.com`, schemes). */
export function safeNextPath(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /[\u0000-\u001f]/.test(raw)) return fallback;
  // Dot segments can hide a second slash: `/.//evil.com` resolves to `//evil.com`.
  return URL.canParse(raw, 'http://x') && !new URL(raw, 'http://x').pathname.startsWith('//') ? raw : fallback;
}
