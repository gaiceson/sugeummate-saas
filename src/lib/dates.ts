const KST_MS = 9 * 3_600_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value) || value < '2000-01-01') return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** 한국 시각 기준 오늘 (YYYY-MM-DD). The server itself may run in any time zone. */
export function kstDate(now: number = Date.now()): string {
  return new Date(now + KST_MS).toISOString().slice(0, 10);
}

/** YYYY-MM-DD HH:mm in Korean time. */
export function kstDateTime(ms: number = Date.now()): string {
  return new Date(ms + KST_MS).toISOString().slice(0, 16).replace('T', ' ');
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`; positive when `to` is later. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Epoch range [start, end) of the Korean calendar month containing `now`, plus its date bounds. */
export function kstMonth(now: number = Date.now()): { first: string; last: string; start: number; end: number } {
  const [y, m] = kstDate(now).split('-').map(Number) as [number, number];
  const start = Date.UTC(y, m - 1, 1) - KST_MS;
  const end = Date.UTC(y, m, 1) - KST_MS;
  return { first: kstDate(start), last: kstDate(end - 1), start, end };
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
export function koreanDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${WEEKDAYS[d.getUTCDay()]})`;
}
