import type { Db } from '../db';
import { AppError } from '../errors';
import { toCsv } from '../csv';
import { kstDate } from '../dates';
import { ko } from '../i18n/ko';
import { limitsFor } from '../plans';
import { listInvoices, type InvoiceFilter } from './invoices';
import type { TaxRequestRow, WorkspaceRow } from '../types';

const HEADER = ['청구번호', '청구일', '입금예정일', '입금완료일', '상태', '거래처명', '담당자', '거래처 사업자번호', '거래처 상호(세금계산서)', '세금계산서 이메일', '과세구분', '공급가액', '부가세', '원천징수액', '최종입금액', '세금계산서', '세금계산서 발행일'];

/** 세무사 전달용 CSV. The reader is a Korean accountant, so it is Korean in either UI language. Drafts are left out unless asked for. */
export function exportCsv(db: Db, workspace: WorkspaceRow, filter: InvoiceFilter, now: number = Date.now()): string {
  if (!limitsFor(workspace, now).csv) throw new AppError('plan_required');
  const latest = db.prepare('SELECT * FROM tax_requests WHERE invoice_id = ? ORDER BY created_at DESC LIMIT 1');
  const rows = listInvoices(db, workspace.id, filter).rows.filter((i) => i.status !== 'draft' || filter.status === 'draft');
  return toCsv(
    HEADER,
    rows.reverse().map((i) => {
      const tax = latest.get(i.id) as TaxRequestRow | undefined;
      const taxState = !i.tax_invoice ? '해당없음' : tax?.issued_at ? '발행완료' : tax ? '발행요청' : '미요청';
      return [
        i.number, i.issue_date, i.due_date, i.paid_at ? kstDate(i.paid_at) : '', ko.status[i.status], i.client_name, i.contact_name, tax?.biz_no, tax?.company, tax?.email, ko.taxMode[i.tax_mode],
        i.supply_amount, i.vat_amount, i.withholding_amount, i.total_amount, taxState, tax?.issued_at ? kstDate(tax.issued_at) : '',
      ];
    }),
  );
}
