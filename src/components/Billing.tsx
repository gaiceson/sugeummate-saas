'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorText, OkText } from './Flash';
import type { PreparedPayment } from '@/lib/billing/service';
import type { EasyPay } from '@/lib/env';
import { isErrorCode } from '@/lib/errors';
import type { Dict } from '@/lib/i18n';
import type { Tier } from '@/lib/plans';

type Method = 'CARD' | 'TRANSFER' | EasyPay;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(isErrorCode(json.error) ? json.error : 'unknown');
  return json;
}

const complete = (paymentId: string) => post('/api/billing/portone/complete', { paymentId });

/** Shows the result and reloads the server-rendered plan, badge and history. */
function useFinish(): () => void {
  const router = useRouter();
  return useCallback(() => {
    router.replace('/dashboard/billing?ok=passPaid');
    router.refresh();
  }, [router]);
}

const messageOf = (d: Dict, e: unknown) => d.errors[e instanceof Error && isErrorCode(e.message) ? e.message : 'unknown'];

export interface TierOption {
  tier: Tier;
  name: string;
  price: string;
  action: 'buy' | 'extend' | 'blocked';
}

export function Checkout({ d, options, easyPay, email }: { d: Dict; options: TierOption[]; easyPay: EasyPay[]; email: string }) {
  const t = d.billing;
  const finish = useFinish();
  const [method, setMethod] = useState<Method>('CARD');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function pay(tier: Tier) {
    setBusy(true);
    setError('');
    try {
      const order = await post<PreparedPayment>('/api/billing/portone/prepare', { tier });
      if (order.mode === 'portone_v2') {
        const PortOne = await import('@portone/browser-sdk/v2');
        const res = await PortOne.requestPayment({
          storeId: order.storeId,
          channelKey: order.channelKey,
          paymentId: order.paymentId,
          orderName: order.orderName,
          totalAmount: order.totalAmount,
          currency: 'KRW',
          redirectUrl: order.redirectUrl,
          // KICC accepts addresses of up to 50 characters.
          ...(email.length <= 50 ? { customer: { email } } : {}),
          ...(method === 'CARD' || method === 'TRANSFER' ? { payMethod: method } : { payMethod: 'EASY_PAY' as const, easyPay: { easyPayProvider: method } }),
        });
        // Undefined: the browser is being redirected (mobile) and comes back to this page with ?paymentId=.
        if (!res) return;
        if (res.code !== undefined) {
          setError(res.message || t.canceled);
          setBusy(false);
          return;
        }
      }
      await complete(order.paymentId);
      finish();
      setBusy(false);
    } catch (e) {
      setError(messageOf(d, e));
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {error && <ErrorText>{error}</ErrorText>}
      <fieldset>
        <legend className="label">{t.method}</legend>
        <div className="choices">
          {(['CARD', 'TRANSFER', ...easyPay] as Method[]).map((m) => (
            <label key={m} className="choice">
              <input type="radio" name="method" checked={method === m} onChange={() => setMethod(m)} /> {t[m]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="row">
        {options.map((o) => (
          <button key={o.tier} type="button" className="btn btn-l" disabled={busy || o.action === 'blocked'} onClick={() => pay(o.tier)} data-testid={`pay-${o.tier}`}>
            {busy ? t.processing : o.action === 'blocked' ? `${o.name} · ${t.higherActive}` : `${o.name} ${o.price} ${o.action === 'extend' ? t.extend : t.buy}`}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Finishes a payment that came back through a redirect. The page shows it instead of the checkout, so nobody pays twice meanwhile. */
export function PaymentReturn({ d, paymentId }: { d: Dict; paymentId: string }) {
  const router = useRouter();
  const finish = useFinish();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    complete(paymentId).then(finish, (e) => router.replace(`/dashboard/billing?error=${e instanceof Error && isErrorCode(e.message) ? e.message : 'unknown'}`));
  }, [paymentId, finish, router]);
  return <OkText>{d.billing.confirming}</OkText>;
}

export function Recheck({ d, paymentId }: { d: Dict; paymentId: string }) {
  const finish = useFinish();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn btn-line btn-s"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          complete(paymentId).then(finish, (e) => {
            setMessage(messageOf(d, e));
            setBusy(false);
          });
        }}
      >
        {d.billing.recheck}
      </button>
      {message && (
        <p className="hint" role="alert">
          {message}
        </p>
      )}
    </>
  );
}
