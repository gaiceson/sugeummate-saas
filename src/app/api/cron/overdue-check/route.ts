import { getDb } from '@/lib/db';
import { secretEnv } from '@/lib/env';
import { pruneRateLimits } from '@/lib/rate-limit';
import { pruneSessions } from '@/lib/services/auth';
import { markOverdue } from '@/lib/services/invoices';
import { safeEqual, sha256Hex } from '@/lib/tokens';

export const dynamic = 'force-dynamic';

/** Daily: turns invoices past their due date into 연체 and clears expired sessions. Idempotent. */
export function POST(req: Request): Response {
  const secret = secretEnv('CRON_SECRET');
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? req.headers.get('x-cron-secret') ?? '';
  if (!secret || !safeEqual(sha256Hex(given), sha256Hex(secret))) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const db = getDb();
  const overdue = markOverdue(db);
  pruneSessions(db);
  pruneRateLimits(db);
  return Response.json({ ok: true, overdue });
}
