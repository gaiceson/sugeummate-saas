import { isValidDate } from './dates';
import type { InvoiceFilter } from './services/invoices';
import { STATUSES, type InvoiceStatus } from './types';

/** Reads list filters from a query string; anything malformed is ignored. */
export function parseFilter(get: (name: string) => string | null | undefined): InvoiceFilter {
  const status = get('status') ?? '';
  const [from, to] = [get('from') ?? '', get('to') ?? ''];
  const q = (get('q') ?? '').trim().slice(0, 100);
  return {
    ...(status === 'unpaid' || (STATUSES as readonly string[]).includes(status) ? { status: status as InvoiceStatus | 'unpaid' } : {}),
    ...(isValidDate(from) ? { from } : {}),
    ...(isValidDate(to) ? { to } : {}),
    ...(q ? { q } : {}),
  };
}

export function filterQuery(f: InvoiceFilter, extra: Record<string, string> = {}): string {
  const s = new URLSearchParams({ ...(f as Record<string, string>), ...extra }).toString();
  return s ? `?${s}` : '';
}
