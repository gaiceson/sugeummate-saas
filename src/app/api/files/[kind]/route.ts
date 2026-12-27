import { getAuth } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { fileResponse, jsonError } from '@/lib/http';
import { isFileKind, loadFile } from '@/lib/services/workspace';

/** The workspace's own documents; the workspace comes from the session, never from the URL. */
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }): Promise<Response> {
  const ctx = await getAuth();
  const { kind } = await params;
  const file = ctx && isFileKind(kind) ? loadFile(getDb(), ctx.workspace.id, kind) : null;
  return file ? fileResponse(file) : jsonError('not_found', 404);
}
