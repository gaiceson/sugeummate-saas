import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export function GET(): Response {
  getDb().prepare('SELECT 1').get();
  return Response.json({ ok: true });
}
