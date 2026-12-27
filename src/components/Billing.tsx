'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selectedTier, setSelectedTier] = useState<Tier>('pro');
  // Pro cannot be bought while Business is active, so Business is the one selected then.
  const selected = options.find((o) => o.tier === selectedTier && o.action !== 'blocked') ?? options.find((o) => o.action !== 'blocked')!;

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
    <>
      <PlanCards
        d={d}
        current={current}
        pick={{
          selected: selected.tier,
          disabled: options.filter((o) => busy || o.action === 'blocked').map((o) => o.tier),
          onPick: (tier) => {
            setSelectedTier(tier);
            setError('');
          },
        }}
      />
      <section className="card stack" data-testid="checkout">
        <div>
          <h2>{t.chosen}</h2>
          <p className="chosen" data-testid="chosen">
            <strong>{selected.name}</strong> · {selected.price} {d.pricing.perPass}
          </p>
        </div>
        <fieldset disabled={busy}>
          <legend className="label">{t.method}</legend>
          <div className="choices pay-methods">
            {(['CARD', 'TRANSFER', ...easyPay] as Method[]).map((m) => (
              <label key={m} className="choice">
                <input type="radio" name="method" checked={method === m} onChange={() => setMethod(m)} /> {t[m]}
              </label>
            ))}
          </div>
        </fieldset>
        {error && <ErrorText>{error}</ErrorText>}
        <button type="button" className="btn btn-l pay-btn" disabled={busy} onClick={() => pay(selected.tier)} data-testid="pay">
          {busy ? t.processing : `${selected.name} ${selected.price} ${selected.action === 'extend' ? t.extend : t.buy}`}
        </button>
      </section>
    </>
  );
}

interface Pick {
  selected: Tier;
  disabled: Tier[];
  onPick: (tier: Tier) => void;
}

/** The three plans. With `pick`, Pro and Business can be chosen; choosing never starts a payment. */
export function PlanCards({ d, current, pick }: { d: Dict; current: Plan; pick?: Pick }) {
  return (
    <div className="plans" style={{ marginTop: 0 }}>
      {(['free', 'pro', 'business'] as Plan[]).map((p) => {
        const on = p === (pick ? pick.selected : current);
        return (
          <section key={p} className={on ? 'card plan plan-on' : 'card plan'} data-testid={`plan-${p}`}>
            {pick && p !== 'free' && (
              <input type="radio" name="tier" className="plan-pick" aria-label={d.pricing[p].name} checked={on} disabled={pick.disabled.includes(p)} onChange={() => pick.onPick(p)} />
            )}
            <div className="row between">
              <h2>{d.pricing[p].name}</h2>
              <div className="row">
                {p === current && <span className="badge">{d.pricing.current}</span>}
                {pick && on && <span className="badge badge-paid">{d.billing.selected}</span>}
              </div>
            </div>
            <p className="price">
              {p === 'free' ? '0원' : formatWon(PRICES[p])} {p !== 'free' && <small>{d.pricing.perPass}</small>}
            </p>
            <ul>
              {d.pricing[p].features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </section>
        );
      })}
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
