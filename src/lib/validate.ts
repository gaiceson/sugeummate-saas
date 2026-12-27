import { AppError, type ErrorCode } from './errors';

const EMAIL_RE = /^[^\s@<>"',;:]+@[^\s@<>"',;:]+\.[^\s@<>"',;:]{2,}$/;

export function normalizeEmail(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (v.length > 254 || !EMAIL_RE.test(v)) throw new AppError('email_invalid');
  return v;
}

/** Trimmed, length-capped single-line text; '' when missing. */
export function optionalText(raw: unknown, max: number): string {
  const v = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (v.length > max) throw new AppError('invalid_input');
  return v;
}

export function requireText(raw: unknown, max: number, code: ErrorCode = 'name_required'): string {
  const v = optionalText(raw, max);
  if (!v) throw new AppError(code);
  return v;
}

/** Keeps line breaks; strips other control characters. */
export function multilineText(raw: unknown, max: number): string {
  const v = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim() : '';
  if (v.length > max) throw new AppError('invalid_input');
  return v;
}

/** 사업자등록번호: 10자리 + 국세청 검증번호. Returns the 000-00-00000 form. */
export function normalizeBizNo(raw: unknown): string {
  const digits = String(raw ?? '').replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(digits)) throw new AppError('biz_no_invalid');
  const n = [...digits].map(Number) as number[];
  const weights = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  const sum = weights.reduce((acc, w, i) => acc + w * n[i]!, 0) + Math.floor((5 * n[8]!) / 10);
  if ((10 - (sum % 10)) % 10 !== n[9]) throw new AppError('biz_no_invalid');
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

/** Empty, or a phone number written with digits, +, -, spaces and parentheses. */
export function optionalPhone(raw: unknown): string {
  const v = optionalText(raw, 30);
  if (v && (!/^[\d+() -]+$/.test(v) || v.replace(/\D/g, '').length < 8)) throw new AppError('phone_invalid');
  return v;
}

/** Reads a FormData field as a string ('' for files/missing). */
export function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
}
