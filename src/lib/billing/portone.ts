import { createHmac } from 'node:crypto';
import { AppError } from '../errors';
import { allowTestChannel, secretEnv, type Env } from '../env';
import { safeEqual } from '../tokens';

const API = 'https://api.portone.io';
const TOLERANCE_SEC = 5 * 60;

/** The part of PortOne's V2 `Payment` object that decides whether a pass is granted. */
export interface PortOnePayment {
  id: string;
  status: string;
  storeId?: string;
  currency?: string;
  amount?: { total?: number; paid?: number; cancelled?: number };
  channel?: { type?: string; key?: string };
  cancellations?: { status?: string; cancelledAt?: string }[];
}

export type FetchPayment = (paymentId: string) => Promise<PortOnePayment | null>;

/** When the first cancellation went through. A refund can be noticed late, but the pass ended when the money went back. */
export function canceledAt(p: PortOnePayment): number | null {
  const times = (Array.isArray(p.cancellations) ? p.cancellations : []).filter((c) => c.status === 'SUCCEEDED').map((c) => Date.parse(c.cancelledAt ?? '')).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}

/** Null when PortOne does not know the payment; throws `billing_unavailable` when no answer can be had. */
export function portoneFetcher(env: Env = process.env, http: typeof fetch = fetch): FetchPayment {
  return async (paymentId) => {
    let res: Response;
    try {
      res = await http(`${API}/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `PortOne ${secretEnv('PORTONE_API_SECRET', env)}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AppError('billing_unavailable');
    }
    if (res.status === 404) return null;
    if (!res.ok) {
      console.error(`[sugeummate:billing] PortOne lookup failed: HTTP ${res.status}`);
      throw new AppError('billing_unavailable');
    }
    try {
      return (await res.json()) as PortOnePayment;
    } catch {
      throw new AppError('billing_unavailable');
    }
  };
}

/**
 * Compares what PortOne says was paid with what we asked for. Returns the first difference, or null.
 * The browser chooses the store, channel and amount it hands to the SDK, so all of them are checked here.
 */
export function findMismatch(p: PortOnePayment, expected: { paymentId: string; amount: number }, env: Env = process.env): string | null {
  if (p.id !== expected.paymentId) return 'payment id';
  if (p.storeId !== secretEnv('NEXT_PUBLIC_PORTONE_STORE_ID', env)) return 'store';
  if (p.currency !== 'KRW') return `currency ${String(p.currency)}`;
  if (p.amount?.total !== expected.amount) return `amount ${String(p.amount?.total)}`;
  if (p.channel?.key !== undefined && p.channel.key !== secretEnv('NEXT_PUBLIC_PORTONE_CHANNEL_KEY', env)) return 'channel';
  if (p.channel?.type !== 'LIVE' && !allowTestChannel(env)) return `channel type ${String(p.channel?.type)}`;
  return null;
}

/** Standard Webhooks signature: HMAC-SHA256 over `id.timestamp.body`, five-minute tolerance. */
export function verifyWebhook(secret: string, body: string, headers: { get(name: string): string | null }, now: number = Date.now()): boolean {
  const id = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signatures = headers.get('webhook-signature');
  if (!secret || !id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_SEC) return false;
  const expected = signWebhook(secret, id, timestamp, body);
  return signatures.split(' ').some((s) => s.startsWith('v1,') && safeEqual(s.slice(3), expected));
}

export function signWebhook(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  return createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
}
