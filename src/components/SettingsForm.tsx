'use client';

import { useActionState, useState } from 'react';
import { settingsAction } from '@/app/actions';
import type { Dict } from '@/lib/i18n';
import { ErrorText, OkText } from './Flash';

export type SettingsValues = Record<'name' | 'bizNo' | 'ceoName' | 'contact' | 'bankName' | 'bankAccount' | 'bankHolder' | 'portalMessage', string>;

export function SettingsForm({ d, initial, readOnly, branding }: { d: Dict; initial: SettingsValues; readOnly: boolean; branding: boolean }) {
  const t = d.settings;
  const [state, action, pending] = useActionState(settingsAction, { error: null });
  const [v, setV] = useState(initial);
  const input = (name: keyof SettingsValues, max: number) => ({ id: name, name, value: v[name], maxLength: max, onChange: (e: { target: { value: string } }) => setV({ ...v, [name]: e.target.value }) });
  return (
    <form action={action}>
      <fieldset className="stack" disabled={readOnly}>
        {state.error && <ErrorText>{d.errors[state.error]}</ErrorText>}
        {state.saved && !pending && <OkText>{d.flash.saved}</OkText>}
        <section className="card">
          <h2>{t.info}</h2>
          <p className="soft small">{t.infoHint}</p>
          <div className="fields" style={{ marginTop: 16 }}>
            <div>
              <label htmlFor="name">{t.name}</label>
              <input {...input('name', 100)} required />
            </div>
            <div>
              <label htmlFor="bizNo">{t.bizNo}</label>
              <input {...input('bizNo', 20)} placeholder="000-00-00000" inputMode="numeric" />
            </div>
            <div>
              <label htmlFor="ceoName">{t.ceo}</label>
              <input {...input('ceoName', 60)} />
            </div>
            <div>
              <label htmlFor="contact">{t.contact}</label>
              <input {...input('contact', 100)} />
            </div>
          </div>
        </section>
        <section className="card">
          <h2>{t.bank}</h2>
          <div className="fields">
            <div>
              <label htmlFor="bankName">{t.bankName}</label>
              <input {...input('bankName', 30)} />
            </div>
            <div>
              <label htmlFor="bankAccount">{t.bankAccount}</label>
              <input {...input('bankAccount', 40)} inputMode="numeric" pattern="[0-9 \-]+" />
            </div>
            <div>
              <label htmlFor="bankHolder">{t.bankHolder}</label>
              <input {...input('bankHolder', 60)} />
            </div>
          </div>
        </section>
        <section className="card">
          <label htmlFor="portalMessage">{t.message}</label>
          <textarea {...input('portalMessage', 500)} disabled={!branding} />
          <p className="hint">{branding ? t.messageHint : t.locked}</p>
        </section>
        <div>
          <button className="btn" disabled={pending}>
            {d.common.save}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
