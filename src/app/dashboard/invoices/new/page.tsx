import Link from 'next/link';
import { BankNotice, InvoiceForm } from '@/components/InvoiceForm';
import { requireAuth } from '@/lib/auth/current';
import { addDays, kstDate } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { limitsFor } from '@/lib/plans';
import { countActive } from '@/lib/services/invoices';
import { hasBankInfo } from '@/lib/services/workspace';

export default async function NewInvoicePage() {
  const { workspace } = await requireAuth();
  const { d } = await getI18n();
  const today = kstDate();
  const bankReady = hasBankInfo(workspace);
  return (
    <div className="stack">
      <h1>{d.form.newTitle}</h1>
      {countActive(getDb(), workspace.id) >= limitsFor(workspace).activeInvoices && (
        <div className="notice" data-testid="limit-notice">
          <p>{d.errors.limit_invoices}</p>
          <Link href="/dashboard/billing" className="btn btn-s">
            {d.common.upgrade}
          </Link>
        </div>
      )}
      {!bankReady && <BankNotice d={d} />}
      <InvoiceForm
        d={d}
        minDate={today}
        bankReady={bankReady}
        initial={{ published: false, clientName: '', contactName: '', contactEmail: '', contactPhone: '', taxMode: 'vat_extra', taxInvoice: true, dueDate: addDays(today, 14), memo: '', items: [{ name: '', quantity: '1', unitPrice: '' }] }}
      />
    </div>
  );
}
