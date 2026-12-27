import type { Dict } from '@/lib/i18n';
import { calcTax, formatQuantity, formatWon } from '@/lib/tax';
import type { InvoiceRow, ItemRow } from '@/lib/types';

/** Items and totals, shared by the dashboard and the client page so both always show the same figures. */
export function InvoiceTable({ d, invoice, items }: { d: Dict; invoice: InvoiceRow; items: ItemRow[] }) {
  const t = d.form;
  const withheld = invoice.tax_mode === 'withholding' ? calcTax(invoice.supply_amount, 'withholding') : null;
  return (
    <div className="stack">
      <div className="table-wrap">
        <table className="lines">
          <thead>
            <tr>
              <th>{t.itemName}</th>
              <th className="right">{t.qty}</th>
              <th className="right">{t.price}</th>
              <th className="right">{t.amount}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.position}>
                <td>{i.name}</td>
                <td className="num right">{formatQuantity(i.quantity_x100)}</td>
                <td className="num right">{i.unit_price.toLocaleString('ko-KR')}</td>
                <td className="num right">{formatWon(i.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="sum">
        <dt>{withheld ? t.fee : t.supply}</dt>
        <dd>{formatWon(invoice.supply_amount)}</dd>
        {withheld ? (
          <>
            <dt>{t.incomeTax}</dt>
            <dd>-{formatWon(withheld.incomeTax)}</dd>
            <dt>{t.localTax}</dt>
            <dd>-{formatWon(withheld.localTax)}</dd>
          </>
        ) : (
          <>
            <dt>{t.vat}</dt>
            <dd>{formatWon(invoice.vat_amount)}</dd>
          </>
        )}
        <dt className="total">{t.total}</dt>
        <dd className="total" data-testid="total">
          {formatWon(invoice.total_amount)}
        </dd>
      </dl>
    </div>
  );
}
