import { reconcilePayments } from '@/lib/billing/service';
import { getDb } from '@/lib/db';
import { secretEnv } from '@/lib/env';
import { pruneRateLimits } from '@/lib/rate-limit';
import { pruneSessions } from '@/lib/services/auth';
import { markOverdue } from '@/lib/services/invoices';
import { safeEqual, sha256Hex } from '@/lib/tokens';

export const dynamic = 'force-dynamic';

/** Daily: turns invoices past their due date into 연체, clears expired sessions and checks payments with PortOne. Idempotent. */
export async function POST(req: Request): Promise<Response> {
  const secret = secretEnv('CRON_SECRET');
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? req.headers.get('x-cron-secret') ?? '';
  if (!secret || !safeEqual(sha256Hex(given), sha256Hex(secret))) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const db = getDb();
  const overdue = markOverdue(db);
  pruneSessions(db);
  pruneRateLimits(db);
  return Response.json({ ok: true, overdue, payments: await reconcilePayments(db) });
}
