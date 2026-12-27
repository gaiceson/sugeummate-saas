import type { Db } from '../db';
import { AppError } from '../errors';
import { billingMode, getAppUrl, secretEnv, type Env } from '../env';
import { logActivity } from '../activity';
import { applyPass, effectivePlan, PRICES, type PlanState, type Tier } from '../plans';
import { getWorkspace, requireOwner } from '../services/auth';
import { findMismatch, portoneFetcher, type FetchPayment, type PortOnePayment } from './portone';
import type { AuthContext, BillingPaymentRow } from '../types';

export const TIER_NAME: Record<Tier, string> = { pro: 'Pro', business: 'Business' };

/** `sugeum_{workspaceId}_{tier}_{ts}` — at most 40 characters, the limit KICC puts on an order number. */
export function buildPaymentId(workspaceId: string, tier: Tier, now: number): string {
  return `sugeum_${workspaceId}_${tier}_${now}`;
}

export interface PreparedPayment {
  mode: 'portone_v2' | 'mock';
  paymentId: string;
  storeId: string;
  channelKey: string;
  orderName: string;
  totalAmount: number;
  redirectUrl: string;
}

/** Registers the order first, so the server never has to believe the browser about tier, price or owner. */
export function preparePayment(db: Db, ctx: AuthContext, tier: Tier, opts: { now?: number; env?: Env } = {}): PreparedPayment {
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();
  requireOwner(ctx);
  const mode = billingMode(env);
  if (mode === 'off') throw new AppError('billing_not_configured');
  if (tier === 'pro' && effectivePlan(getWorkspace(db, ctx.workspace.id)!, now) === 'business') throw new AppError('billing_downgrade');
  // Two clicks within one millisecond must still be two orders.
  let paymentId = '';
  for (let ts = now; !paymentId; ts++) {
    const id = buildPaymentId(ctx.workspace.id, tier, ts);
    if (db.prepare('INSERT OR IGNORE INTO billing_payments (payment_id, workspace_id, tier, amount, created_at) VALUES (?, ?, ?, ?, ?)').run(id, ctx.workspace.id, tier, PRICES[tier], now).changes === 1) paymentId = id;
  }
  return {
    mode,
    paymentId,
    storeId: secretEnv('NEXT_PUBLIC_PORTONE_STORE_ID', env),
    channelKey: secretEnv('NEXT_PUBLIC_PORTONE_CHANNEL_KEY', env),
    orderName: `수금메이트 ${TIER_NAME[tier]} 30일 이용권`,
    totalAmount: PRICES[tier],
    redirectUrl: `${getAppUrl(env)}/dashboard/billing`,
  };
}

function getPayment(db: Db, paymentId: string): BillingPaymentRow | undefined {
  return db.prepare('SELECT * FROM billing_payments WHERE payment_id = ?').get(paymentId) as BillingPaymentRow | undefined;
}

/** In mock mode every registered order counts as paid in full. */
function mockFetcher(db: Db, env: Env): FetchPayment {
  return async (paymentId) => {
    const row = getPayment(db, paymentId);
    if (!row) return null;
    return { id: paymentId, status: 'PAID', storeId: secretEnv('NEXT_PUBLIC_PORTONE_STORE_ID', env), currency: 'KRW', amount: { total: row.amount }, channel: { type: 'LIVE' } };
  };
}

export function defaultFetcher(db: Db, env: Env = process.env): FetchPayment {
  const mode = billingMode(env);
  if (mode === 'off') throw new AppError('billing_not_configured');
  return mode === 'mock' ? mockFetcher(db, env) : portoneFetcher(env);
}

/**
 * Rebuilds the plan from the passes that are still paid for, in the order they were granted. Granting and
 * refunding share this one calculation, so a refund takes back exactly what its payment had added.
 */
function recomputePlan(db: Db, workspaceId: string): void {
  const passes = db.prepare(`SELECT tier, granted_at FROM billing_payments WHERE workspace_id = ? AND status = 'paid' ORDER BY granted_at, payment_id`).all(workspaceId) as { tier: Tier; granted_at: number }[];
  const state = passes.reduce<PlanState>((s, p) => applyPass(s, p.tier, p.granted_at), { plan: 'free', plan_expires_at: null });
  db.prepare('UPDATE workspaces SET plan = ?, plan_expires_at = ? WHERE id = ?').run(state.plan, state.plan_expires_at, workspaceId);
}

export type Settlement = 'granted' | 'already_granted' | 'refunded' | 'failed' | 'mismatch' | 'not_paid' | 'canceled';

/** Applies PortOne's current view of a payment. Safe to run any number of times, from any path, in any order. */
export function settle(db: Db, paymentId: string, p: PortOnePayment | null, opts: { now?: number; env?: Env } = {}): Settlement {
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();
  return db.transaction((): Settlement => {
    const row = getPayment(db, paymentId);
    if (!row) throw new AppError('not_found');
    const setStatus = (status: BillingPaymentRow['status'], note = '') => db.prepare('UPDATE billing_payments SET status = ?, note = ? WHERE payment_id = ?').run(status, note.slice(0, 200), paymentId);

    if (p?.status === 'PAID') {
      if (row.status === 'paid') return 'already_granted';
      // Cancelled for good: a slower request still carrying the earlier PAID answer must not revive it.
      if (row.status === 'refunded') return 'canceled';
      const mismatch = findMismatch(p, { paymentId, amount: row.amount }, env);
      if (mismatch) {
        setStatus('mismatch', mismatch);
        console.error(`[sugeummate:billing] payment ${paymentId} refused: unexpected ${mismatch}`);
        return 'mismatch';
      }
      db.prepare(`UPDATE billing_payments SET status = 'paid', note = '', granted_at = ? WHERE payment_id = ?`).run(now, paymentId);
      recomputePlan(db, row.workspace_id);
      logActivity(db, row.workspace_id, null, { label: 'portone', ip: '' }, 'pass_granted', now);
      return 'granted';
    }
    // 환불규정: 부분환불은 남은 기간을 정산하는 해지이므로, 전액·부분 취소 모두 해당 이용권을 종료한다.
    if (p?.status === 'CANCELLED' || p?.status === 'PARTIAL_CANCELLED') {
      const wasPaid = row.status === 'paid';
      if (row.status !== 'refunded') setStatus('refunded', p.status);
      if (!wasPaid) return 'canceled';
      recomputePlan(db, row.workspace_id);
      logActivity(db, row.workspace_id, null, { label: 'portone', ip: '' }, 'pass_revoked', now);
      return 'refunded';
    }
    if (p?.status === 'FAILED') {
      if (row.status === 'pending') setStatus('failed');
      return 'failed';
    }
    return 'not_paid';
  }).immediate();
}

/** Called by the buyer's browser after checkout. Only the workspace that placed the order may complete it. */
export async function completePayment(db: Db, ctx: AuthContext, paymentId: string, opts: { fetchPayment?: FetchPayment; now?: number; env?: Env } = {}): Promise<void> {
  const row = getPayment(db, paymentId);
  if (!row || row.workspace_id !== ctx.workspace.id) throw new AppError('not_found');
  const result = settle(db, paymentId, await (opts.fetchPayment ?? defaultFetcher(db, opts.env))(paymentId), opts);
  if (result === 'mismatch') throw new AppError('billing_mismatch');
  if (result === 'canceled' || result === 'refunded') throw new AppError('billing_canceled');
  if (result === 'not_paid' || result === 'failed') throw new AppError('billing_not_paid');
}

/**
 * Handles a webhook whose signature has been verified. The body is only a hint about which payment to
 * look up. An event is recorded once it has been dealt with, so one that failed half-way is retried.
 */
export async function handleWebhook(db: Db, eventId: string, body: unknown, opts: { fetchPayment?: FetchPayment; now?: number; env?: Env } = {}): Promise<string> {
  const event = (body ?? {}) as { type?: unknown; data?: { paymentId?: unknown } };
  const type = typeof event.type === 'string' ? event.type : '';
  const paymentId = typeof event.data?.paymentId === 'string' ? event.data.paymentId : '';
  if (db.prepare('SELECT 1 FROM billing_events WHERE event_id = ?').get(eventId)) return 'duplicate';
  // Other products may share the PortOne store: payments we did not register are none of our business.
  const outcome = type.startsWith('Transaction.') && getPayment(db, paymentId) ? settle(db, paymentId, await (opts.fetchPayment ?? defaultFetcher(db, opts.env))(paymentId), opts) : 'ignored';
  db.prepare('INSERT OR IGNORE INTO billing_events (event_id, type, payment_id, outcome, received_at) VALUES (?, ?, ?, ?, ?)').run(eventId, type.slice(0, 100), paymentId.slice(0, 100), outcome, opts.now ?? Date.now());
  return outcome;
}

export function listPayments(db: Db, workspaceId: string): BillingPaymentRow[] {
  return db.prepare('SELECT * FROM billing_payments WHERE workspace_id = ? ORDER BY created_at DESC, payment_id DESC LIMIT 30').all(workspaceId) as BillingPaymentRow[];
}
