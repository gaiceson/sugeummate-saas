import { getAuth } from '@/lib/auth/current';
import { csvResponse } from '@/lib/csv';
import { kstDate } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { parseFilter } from '@/lib/filters';
import { seeOther } from '@/lib/http';
import { exportCsv } from '@/lib/services/export';
import { markOverdue } from '@/lib/services/invoices';

export async function GET(req: Request): Promise<Response> {
  const ctx = await getAuth();
  if (!ctx) return seeOther('/login');
  const params = new URL(req.url).searchParams;
  try {
    const db = getDb();
    markOverdue(db, Date.now(), ctx.workspace.id);
    return csvResponse(`sugeummate-${kstDate()}.csv`, exportCsv(db, ctx.workspace, parseFilter((n) => params.get(n))));
  } catch (e) {
    if (e instanceof AppError) return seeOther(`/dashboard?error=${e.code}`);
    throw e;
  }
}
