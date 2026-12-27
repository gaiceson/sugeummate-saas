import { verifyWebhook } from '@/lib/billing/portone';
import { handleWebhook } from '@/lib/billing/service';
import { getDb } from '@/lib/db';
import { secretEnv } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { jsonError, readBodyCapped } from '@/lib/http';

/** PortOne V2 webhook (version 2024-04-25). Anything but 2xx makes PortOne deliver the event again. */
export async function POST(req: Request): Promise<Response> {
  const bytes = await readBodyCapped(req, 64 * 1024);
  if (!bytes) return jsonError('invalid_input', 413);
  const raw = Buffer.from(bytes).toString('utf8');
  if (!verifyWebhook(secretEnv('PORTONE_WEBHOOK_SECRET'), raw, req.headers)) return jsonError('invalid_signature', 401);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonError('invalid_input', 400);
  }
  try {
    return Response.json({ ok: true, outcome: await handleWebhook(getDb(), req.headers.get('webhook-id')!, body) });
  } catch (e) {
    if (e instanceof AppError) return jsonError(e.code, 503);
    throw e;
  }
}
