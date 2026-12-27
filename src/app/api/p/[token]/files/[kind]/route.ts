import { getDb } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { fileResponse, jsonError } from '@/lib/http';
import { clientIp, hit } from '@/lib/rate-limit';
import { loadPortalFile } from '@/lib/services/portal';
import { isFileKind } from '@/lib/services/workspace';

export async function GET(req: Request, { params }: { params: Promise<{ token: string; kind: string }> }): Promise<Response> {
  const { token, kind } = await params;
  const db = getDb();
  if (!hit(db, 'portalFile', clientIp(req.headers)).ok) return jsonError('rate_limited', 429);
  try {
    if (!isFileKind(kind)) throw new AppError('not_found');
    return fileResponse(loadPortalFile(db, token, kind));
  } catch (e) {
    if (e instanceof AppError) return jsonError('not_found', 404);
    throw e;
  }
}
