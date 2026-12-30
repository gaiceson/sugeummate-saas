import Link from 'next/link';
import { param, type SearchParams } from '@/components/Flash';
import { InvoiceForm, type InvoiceFormValues } from '@/components/InvoiceForm';
import { requireAuth } from '@/lib/auth/current';
import { addDays, kstDate } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { limitsFor } from '@/lib/plans';
import { sampleInvoice } from '@/lib/sample';
import { countActive } from '@/lib/services/invoices';
import { hasBankInfo } from '@/lib/services/workspace';

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { workspace } = await requireAuth();
  const { d } = await getI18n();
  const today = kstDate();
  const sample = param(await searchParams, 'sample') === '1';
  const blank: InvoiceFormValues = { published: false, clientName: '', contactName: '', contactEmail: '', contactPhone: '', taxMode: 'vat_extra', taxInvoice: true, dueDate: addDays(today, 14), memo: '', items: [{ name: '', quantity: '1', unitPrice: '' }] };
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
      {sample && (
        <div className="flash flash-ok stack-s" data-testid="sample-note">
          <p>{d.form.sampleNote}</p>
          <p className="links small">
            <Link href="/dashboard/guide#preview">{d.form.sampleClient}</Link>
            <Link href="/dashboard/invoices/new">{d.form.sampleBlank}</Link>
          </p>
        </div>
      )}
      <InvoiceForm
        // The fields are filled once, so going from the sample to a blank invoice needs a new form.
        key={sample ? 'sample' : 'blank'}
        d={d}
        minDate={today}
        bankReady={hasBankInfo(workspace)}
        initial={sample ? { ...blank, ...sampleInvoice(d) } : blank}
      />
    </div>
  );
}
