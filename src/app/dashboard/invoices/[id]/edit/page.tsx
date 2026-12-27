import { redirect } from 'next/navigation';
import { InvoiceForm } from '@/components/InvoiceForm';
import { requireAuth } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { orNotFound } from '@/lib/page';
import { getInvoice, isEditable, listItems } from '@/lib/services/invoices';
import { hasBankInfo } from '@/lib/services/workspace';

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { workspace } = await requireAuth();
  const { id } = await params;
  const { d } = await getI18n();
  const db = getDb();
  const inv = orNotFound(() => getInvoice(db, workspace.id, id));
  if (!isEditable(inv)) redirect(`/dashboard/invoices/${id}?error=invalid_state`);
  return (
    <div className="stack">
      <h1>
        {d.form.editTitle} <span className="soft num">{inv.number}</span>
      </h1>
      <InvoiceForm
        d={d}
        bankReady={hasBankInfo(workspace)}
        initial={{
          id,
          published: inv.published_at !== null,
          clientName: inv.client_name,
          contactName: inv.contact_name,
          contactEmail: inv.contact_email,
          contactPhone: inv.contact_phone,
          taxMode: inv.tax_mode,
          taxInvoice: inv.tax_invoice === 1,
          dueDate: inv.due_date,
          memo: inv.memo,
          items: listItems(db, id).map((i) => ({ name: i.name, quantity: String(i.quantity_x100 / 100), unitPrice: i.unit_price.toLocaleString('ko-KR') })),
        }}
      />
    </div>
  );
}
