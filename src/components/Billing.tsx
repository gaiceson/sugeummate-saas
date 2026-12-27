'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ErrorText, OkText } from './Flash';
import type { PreparedPayment } from '@/lib/billing/service';
import type { EasyPay } from '@/lib/env';
import { isErrorCode } from '@/lib/errors';
import type { Dict } from '@/lib/i18n';
import { PRICES, type Plan, type Tier } from '@/lib/plans';
import { formatWon } from '@/lib/tax';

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

export function Checkout({ d, current, options, easyPay, email }: { d: Dict; current: Plan; options: TierOption[]; easyPay: EasyPay[]; email: string }) {
  const t = d.billing;
  const finish = useFinish();
  const [method, setMethod] = useState<Method>('CARD');
  const [busy, setBusy] = useState<Tier | null>(null);
  const [error, setError] = useState<{ tier: Tier; text: string } | null>(null);

  async function pay(tier: Tier) {
    setBusy(tier);
    setError(null);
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
          setError({ tier, text: res.message || t.canceled });
          setBusy(null);
          return;
        }
      }
      await complete(order.paymentId);
      finish();
      setBusy(null);
    } catch (e) {
      setError({ tier, text: messageOf(d, e) });
      setBusy(null);
    }
  }

  /** Fills the bottom of a plan card. The button is stretched over the whole card in CSS, so a click anywhere on it pays, once. */
  const action = (plan: Plan) => {
    const o = options.find((x) => x.tier === plan);
    if (!o) return null;
    return (
      <>
        {error?.tier === o.tier && <ErrorText>{error.text}</ErrorText>}
        <button type="button" className="btn btn-wide pay-btn" disabled={busy !== null || o.action === 'blocked'} onClick={() => pay(o.tier)} data-testid={`pay-${o.tier}`}>
          {busy === o.tier ? t.processing : o.action === 'blocked' ? t.higherActive : `${o.name} ${o.price} ${o.action === 'extend' ? t.extend : t.buy}`}
        </button>
      </>
    );
  };

  return (
    <>
      <fieldset className="card" disabled={busy !== null}>
        <legend className="sr">{t.method}</legend>
        <h2 aria-hidden="true">{t.method}</h2>
        <div className="choices pay-methods">
          {(['CARD', 'TRANSFER', ...easyPay] as Method[]).map((m) => (
            <label key={m} className="choice">
              <input type="radio" name="method" checked={method === m} onChange={() => setMethod(m)} /> {t[m]}
            </label>
          ))}
        </div>
      </fieldset>
      <PlanCards d={d} current={current} action={action} />
    </>
  );
}

export function PlanCards({ d, current, action }: { d: Dict; current: Plan; action?: (plan: Plan) => ReactNode }) {
  return (
    <div className="plans" style={{ marginTop: 0 }}>
      {(['free', 'pro', 'business'] as Plan[]).map((p) => (
        <section key={p} className={p === current ? 'card plan plan-on' : 'card plan'} data-testid={`plan-${p}`}>
          <div className="row between">
            <h2>{d.pricing[p].name}</h2>
            {p === current && <span className="badge badge-paid">{d.pricing.current}</span>}
          </div>
          <p className="price">
            {p === 'free' ? '0원' : formatWon(PRICES[p])} {p !== 'free' && <small>{d.pricing.perPass}</small>}
          </p>
          <ul>
            {d.pricing[p].features.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          {action?.(p)}
        </section>
      ))}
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
