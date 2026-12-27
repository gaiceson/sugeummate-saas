'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState } from 'react';
import { saveInvoiceAction } from '@/app/actions';
import type { Dict } from '@/lib/i18n';
import { calcTax, formatWon, lineAmount, parseQuantity, parseWon, sumAmounts, TAX_MODES, type TaxMode } from '@/lib/tax';
import { ErrorText } from './Flash';

interface Line {
  key: number;
  name: string;
  quantity: string;
  unitPrice: string;
}

export interface InvoiceFormValues {
  id?: string;
  published: boolean;
  clientName: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  taxMode: TaxMode;
  taxInvoice: boolean;
  dueDate: string;
  memo: string;
  items: Omit<Line, 'key'>[];
}

type TextField = 'clientName' | 'contactName' | 'contactEmail' | 'contactPhone' | 'dueDate' | 'memo';

/** Opens the settings in a new tab, so that what has been typed into the invoice stays. */
export function BankNotice({ d }: { d: Dict }) {
  return (
    <div className="notice" data-testid="bank-notice">
      <div>
        <p>{d.dash.setup}</p>
        <p className="small">{d.form.bankNewTab}</p>
      </div>
      <Link href="/dashboard/settings" target="_blank" className="btn btn-s">
        {d.dash.setupCta}
      </Link>
    </div>
  );
}

/** Every field is controlled: React resets uncontrolled ones after an action, which would discard input on an error. */
export function InvoiceForm({ initial, d, minDate, bankReady }: { initial: InvoiceFormValues; d: Dict; minDate?: string; bankReady: boolean }) {
  const t = d.form;
  const [state, action, pending] = useActionState(saveInvoiceAction, { error: null });
  const [v, setV] = useState(initial);
  const [lines, setLines] = useState<Line[]>(() => initial.items.map((i, key) => ({ ...i, key })));
  const nextKey = useRef(initial.items.length);

  // Back from the settings tab: check again whether there is an account. The form keeps its input through a refresh.
  const router = useRouter();
  const needsBank = !v.published && (!bankReady || state.error === 'bank_required');
  useEffect(() => {
    if (!needsBank) return;
    const recheck = () => document.visibilityState === 'visible' && router.refresh();
    document.addEventListener('visibilitychange', recheck);
    return () => document.removeEventListener('visibilitychange', recheck);
  }, [needsBank, router]);

  const text = (name: TextField) => ({ id: name, name, value: v[name], onChange: (e: { target: { value: string } }) => setV({ ...v, [name]: e.target.value }) });
  const edit = (key: number, patch: Partial<Line>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const amountOf = (l: Line) => {
    const [q, p] = [parseQuantity(l.quantity), parseWon(l.unitPrice)];
    return q === null || p === null ? 0 : lineAmount(q, p);
  };
  const sum = sumAmounts(lines.map(amountOf));
  const tax = calcTax(sum ?? 0, v.taxMode);
  const withholding = v.taxMode === 'withholding';

  return (
    <form action={action} className="stack">
      {state.error && <ErrorText>{d.errors[state.error]}</ErrorText>}
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <input type="hidden" name="items" value={JSON.stringify(lines.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice })))} />

      <section className="card">
        <h2>{t.client}</h2>
        <div className="fields">
          <div>
            <label htmlFor="clientName">{t.clientName}</label>
            <input {...text('clientName')} required maxLength={100} />
          </div>
          <div>
            <label htmlFor="contactName">
              {t.contactName} <small>({t.optional})</small>
            </label>
            <input {...text('contactName')} maxLength={60} />
          </div>
          <div>
            <label htmlFor="contactEmail">
              {t.contactEmail} <small>({t.optional})</small>
            </label>
            <input {...text('contactEmail')} type="email" maxLength={254} />
          </div>
          <div>
            <label htmlFor="contactPhone">
              {t.contactPhone} <small>({t.optional})</small>
            </label>
            <input {...text('contactPhone')} type="tel" maxLength={30} />
          </div>
        </div>
      </section>

      <section className="card">
        <h2>{t.items}</h2>
        <div className="items">
          <div className="item item-head" aria-hidden="true">
            <span>{t.itemName}</span>
            <span>{t.qty}</span>
            <span>{t.price}</span>
            <span className="right">{t.amount}</span>
            <span />
          </div>
          {lines.map((l) => (
            <div className="item" key={l.key} data-testid="item">
              <input aria-label={t.itemName} value={l.name} onChange={(e) => edit(l.key, { name: e.target.value })} required maxLength={200} />
              <input aria-label={t.qty} placeholder={t.qty} value={l.quantity} onChange={(e) => edit(l.key, { quantity: e.target.value })} inputMode="decimal" required />
              <input
                aria-label={t.price}
                placeholder={t.price}
                value={l.unitPrice}
                onChange={(e) => edit(l.key, { unitPrice: e.target.value })}
                onBlur={() => edit(l.key, { unitPrice: parseWon(l.unitPrice)?.toLocaleString('ko-KR') ?? l.unitPrice })}
                required
              />
              <span className="num right item-amount">{formatWon(amountOf(l))}</span>
              <button type="button" className="btn btn-line icon" aria-label={t.removeItem} disabled={lines.length === 1} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="row">
          <button type="button" className="btn btn-line btn-s" disabled={lines.length >= 50} onClick={() => setLines([...lines, { key: nextKey.current++, name: '', quantity: '1', unitPrice: '' }])}>
            {t.addItem}
          </button>
          <span className="hint">{t.itemHint}</span>
        </div>
      </section>

      <div className="cols">
        <section className="card">
          <h2>{t.tax}</h2>
          <div className="stack">
            <fieldset>
              <legend className="skip">{t.tax}</legend>
              <div className="choices">
                {TAX_MODES.map((m) => (
                  <label key={m} className="choice">
                    <input type="radio" name="taxMode" value={m} checked={v.taxMode === m} onChange={() => setV({ ...v, taxMode: m })} /> {d.taxMode[m]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label className="check">
                <input type="checkbox" name="taxInvoice" checked={v.taxInvoice && !withholding} disabled={withholding} onChange={(e) => setV({ ...v, taxInvoice: e.target.checked })} /> {t.taxInvoice}
              </label>
              <p className="hint">{withholding ? t.taxInvoiceOff : t.taxInvoiceHint}</p>
            </div>
            <div>
              <label htmlFor="dueDate">{t.dueDate}</label>
              <input {...text('dueDate')} type="date" required min={minDate} />
            </div>
          </div>
        </section>

        <section className="card">
          <h2>{t.amount}</h2>
          <dl className="sum" aria-live="polite">
            <dt>{withholding ? t.fee : t.supply}</dt>
            <dd data-testid="sum-supply">{formatWon(tax.supply)}</dd>
            {withholding ? (
              <>
                <dt>{t.incomeTax}</dt>
                <dd>-{formatWon(tax.incomeTax)}</dd>
                <dt>{t.localTax}</dt>
                <dd>-{formatWon(tax.localTax)}</dd>
              </>
            ) : (
              <>
                <dt>{t.vat}</dt>
                <dd data-testid="sum-vat">{formatWon(tax.vat)}</dd>
              </>
            )}
            <dt className="total">{t.total}</dt>
            <dd className="total" data-testid="sum-total">
              {formatWon(tax.total)}
            </dd>
          </dl>
          {sum === null && <ErrorText>{d.errors.amount_invalid}</ErrorText>}
        </section>
      </div>

      <section className="card">
        <label htmlFor="memo">
          {t.memo} <small>({t.optional})</small>
        </label>
        <textarea {...text('memo')} maxLength={2000} />
      </section>

      {/* Again next to the buttons: on a phone the top of the form is far out of sight from here. */}
      {state.error && (
        <div data-testid="form-error">
          <ErrorText>{d.errors[state.error]}</ErrorText>
        </div>
      )}
      {needsBank && <BankNotice d={d} />}
      <div className="row">
        {v.published ? (
          <button className="btn" disabled={pending}>
            {t.saveEdit}
          </button>
        ) : (
          <>
            <button className="btn" name="intent" value="publish" disabled={pending || !bankReady}>
              {t.publish}
            </button>
            <button className="btn btn-line" name="intent" value="draft" disabled={pending}>
              {t.draft}
            </button>
          </>
        )}
      </div>
    </form>
  );
}
