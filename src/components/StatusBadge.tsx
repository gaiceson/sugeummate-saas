import { daysBetween } from '@/lib/dates';
import type { Dict } from '@/lib/i18n';
import type { InvoiceStatus } from '@/lib/types';

export function StatusBadge({ d, status, dueDate, today }: { d: Dict; status: InvoiceStatus; dueDate: string; today: string }) {
  return (
    <span className={`badge badge-${status}`} data-testid="status">
      {d.status[status]}
      {status === 'overdue' && ` D+${daysBetween(dueDate, today)}`}
    </span>
  );
}
