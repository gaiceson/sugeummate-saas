import type { Db } from '../db';
import { AppError } from '../errors';
import { allowTestChannel, billingMode, getAppUrl, secretEnv, type Env } from '../env';
import { logActivity } from '../activity';
import { DAY_MS, effectivePlan, passPeriods, PRICES, replayPasses, type Pass, type Period, type Tier } from '../plans';
import { getWorkspace, requireOwner } from '../services/auth';
import { canceledAt, findMismatch, portoneFetcher, type FetchPayment, type PortOnePayment } from './portone';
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

/** The passes that count: paid for, or used until a partial refund, and bought in a mode that is still allowed. */
function countedPasses(db: Db, workspaceId: string, env: Env): Pass[] {
  const sources = ['live', 'seed', ...(allowTestChannel(env) ? ['test'] : []), ...(billingMode(env) === 'mock' ? ['mock'] : [])];
  return db
    .prepare(
      `SELECT payment_id AS id, tier, granted_at AS at, ended_at AS endedAt FROM billing_payments
       WHERE workspace_id = ? AND granted_at IS NOT NULL AND (status = 'paid' OR ended_at IS NOT NULL) AND source IN (${sources.map(() => '?').join(',')}) ORDER BY granted_at, payment_id`,
    )
    .all(workspaceId, ...sources) as Pass[];
}

/**
 * Rebuilds the plan from the passes that are still paid for, in the order they were granted. Granting and
 * refunding share this one calculation: a full refund takes back everything its payment had added, a partial
 * one only what was still unused.
 */
export function recomputePlan(db: Db, workspaceId: string, env: Env = process.env): void {
  const state = replayPasses(countedPasses(db, workspaceId, env));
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
      const source = billingMode(env) === 'mock' ? 'mock' : p.channel?.type === 'LIVE' ? 'live' : 'test';
      db.prepare(`UPDATE billing_payments SET status = 'paid', note = '', granted_at = ?, source = ? WHERE payment_id = ?`).run(now, source, paymentId);
      recomputePlan(db, row.workspace_id, env);
      logActivity(db, row.workspace_id, null, { label: 'portone', ip: '' }, 'pass_granted', now);
      return 'granted';
    }
    // 환불규정: 부분환불은 남은 기간을 정산하는 해지이므로, 전액·부분 취소 모두 해당 이용권을 종료한다.
    if (p?.status === 'CANCELLED' || p?.status === 'PARTIAL_CANCELLED') {
      const partial = p.status === 'PARTIAL_CANCELLED';
      // Paid until now, or partially refunded before and now cancelled in full.
      const changes = row.status === 'paid' || (row.ended_at !== null && !partial);
      if (row.status !== 'refunded' || changes) setStatus('refunded', p.status);
      if (!changes) return 'canceled';
      const endedAt = Math.min(now, Math.max(row.granted_at ?? now, canceledAt(p) ?? now));
      db.prepare('UPDATE billing_payments SET ended_at = ? WHERE payment_id = ?').run(partial ? endedAt : null, paymentId);
      recomputePlan(db, row.workspace_id, env);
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

/** What each event announces. Until the lookup agrees, PortOne is asked to deliver the event again. */
const EXPECTED: Record<string, readonly string[]> = {
  'Transaction.Paid': ['PAID', 'FAILED', 'PARTIAL_CANCELLED', 'CANCELLED'],
  'Transaction.PartialCancelled': ['PARTIAL_CANCELLED', 'CANCELLED'],
  'Transaction.Cancelled': ['CANCELLED'],
};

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
  let outcome: Settlement | 'ignored' = 'ignored';
  if (type.startsWith('Transaction.') && getPayment(db, paymentId)) {
    const p = await (opts.fetchPayment ?? defaultFetcher(db, opts.env))(paymentId);
    outcome = settle(db, paymentId, p, opts);
    if (Object.hasOwn(EXPECTED, type) && !EXPECTED[type]!.includes(p?.status ?? '')) throw new AppError('billing_unavailable');
  }
  db.prepare('INSERT OR IGNORE INTO billing_events (event_id, type, payment_id, outcome, received_at) VALUES (?, ?, ?, ?, ?)').run(eventId, type.slice(0, 100), paymentId.slice(0, 100), outcome, opts.now ?? Date.now());
  return outcome;
}

export interface Reconciled {
  checked: number;
  changed: number;
  failed: number;
}

/**
 * Daily check against PortOne, because webhooks alone are not enough: the buyer's browser can redirect them
 * (`noticeUrls`), and they can get lost. Finds refunds of passes in use and payments that were never confirmed.
 */
export async function reconcilePayments(db: Db, opts: { fetchPayment?: FetchPayment; now?: number; env?: Env } = {}): Promise<Reconciled> {
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();
  // Passes bought in a mode that has been switched off since.
  const stale = db.prepare(`SELECT DISTINCT w.id FROM workspaces w JOIN billing_payments p ON p.workspace_id = w.id WHERE w.plan_expires_at > ? AND p.granted_at IS NOT NULL AND p.source IN ('test','mock')`).all(now) as { id: string }[];
  for (const w of stale) recomputePlan(db, w.id, env);

  const result: Reconciled = { checked: 0, changed: 0, failed: 0 };
  if (billingMode(env) !== 'portone_v2') return result;
  const fetchPayment = opts.fetchPayment ?? defaultFetcher(db, env);
  const queue = db
    .prepare(
      `SELECT p.payment_id AS id FROM billing_payments p JOIN workspaces w ON w.id = p.workspace_id
       WHERE ((p.status = 'paid' OR p.ended_at IS NOT NULL) AND p.source IN ('live','test') AND w.plan_expires_at > @now AND p.granted_at > @year)
          OR (p.status IN ('pending','failed') AND p.created_at BETWEEN @week AND @settled)`,
    )
    .all({ now, year: now - 400 * DAY_MS, week: now - 7 * DAY_MS, settled: now - 10 * 60_000 }) as { id: string }[];
  const worker = async () => {
    // Several failures mean PortOne is down or the key is wrong; tomorrow's run tries again.
    for (let next = queue.shift(); next && result.failed < 5; next = queue.shift()) {
      try {
        const outcome = settle(db, next.id, await fetchPayment(next.id), { now, env });
        result.checked++;
        if (outcome === 'granted' || outcome === 'refunded') result.changed++;
      } catch (e) {
        result.failed++;
        console.error(`[sugeummate:billing] reconcile ${next.id}: ${e instanceof Error ? e.message : 'error'}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  return result;
}

/**
 * The payment history: the latest 30 orders that were really charged, each with the time it is used. Orders left
 * unpaid or failed stay in the table only. Refunded and refused ("mismatch") payments are shown, as money moved.
 */
export function listPayments(db: Db, workspaceId: string, env: Env = process.env): (BillingPaymentRow & { period: Period | 'merged' | null })[] {
  const periods = passPeriods(countedPasses(db, workspaceId, env));
  const rows = db
    .prepare(`SELECT * FROM billing_payments WHERE workspace_id = ? AND status IN ('paid','refunded','mismatch') ORDER BY created_at DESC, payment_id DESC LIMIT 30`)
    .all(workspaceId) as BillingPaymentRow[];
  return rows.map((r) => ({ ...r, period: periods.get(r.payment_id) ?? null }));
}
