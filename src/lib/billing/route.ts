import 'server-only';
import { getAuth } from '../auth/current';
import { getDb } from '../db';
import { getAppUrl } from '../env';
import { AppError, type ErrorCode } from '../errors';
import { isCrossSiteRequest, jsonError, readJson } from '../http';
import { hit } from '../rate-limit';
import type { AuthContext } from '../types';

const STATUS: Partial<Record<ErrorCode, number>> = {
  not_found: 404,
  owner_only: 403,
  billing_unavailable: 502,
  billing_not_configured: 503,
  billing_not_paid: 402,
  billing_mismatch: 409,
  billing_canceled: 409,
  billing_downgrade: 409,
};

/** Shared guard of the browser-facing billing endpoints: same origin, logged in, rate limited, JSON in and out. */
export async function billingRoute(req: Request, run: (ctx: AuthContext, body: Record<string, unknown>) => unknown): Promise<Response> {
  if (isCrossSiteRequest(req, getAppUrl())) return jsonError('invalid_input', 403);
  const ctx = await getAuth();
  if (!ctx) return jsonError('invalid_credentials', 401);
  if (!hit(getDb(), 'billing', ctx.workspace.id).ok) return jsonError('rate_limited', 429);
  const body = await readJson(req);
  if (!body) return jsonError('invalid_input', 400);
  try {
    return Response.json(await run(ctx, body), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof AppError) return jsonError(e.code, STATUS[e.code] ?? 400);
    throw e;
  }
}
