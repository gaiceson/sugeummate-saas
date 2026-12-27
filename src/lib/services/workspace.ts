import type { Db } from '../db';
import { AppError } from '../errors';
import { newId } from '../ids';
import { logActivity, type Actor } from '../activity';
import { limitsFor, type PlanLimits } from '../plans';
import { detectFileType, sanitizeFilename } from '../files/magic';
import { deleteFile, readFile, saveFile, storageKey } from '../files/storage';
import { multilineText, normalizeBizNo, optionalText, requireText } from '../validate';
import { requireOwner } from './auth';
import type { AuthContext, FileKind, FileRow, WorkspaceRow } from '../types';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const FILE_KINDS: readonly FileKind[] = ['biz_license', 'bankbook', 'logo'];

export function isFileKind(v: unknown): v is FileKind {
  return (FILE_KINDS as readonly unknown[]).includes(v);
}

const FEATURE: Record<FileKind, keyof PlanLimits> = { biz_license: 'attachments', bankbook: 'attachments', logo: 'branding' };

export function fileAllowed(workspace: WorkspaceRow, kind: FileKind, now?: number): boolean {
  return Boolean(limitsFor(workspace, now)[FEATURE[kind]]);
}

export type SettingsInput = Record<'name' | 'bizNo' | 'ceoName' | 'contact' | 'bankName' | 'bankAccount' | 'bankHolder' | 'portalMessage', unknown>;

export function updateSettings(db: Db, ctx: AuthContext, actor: Actor, input: SettingsInput): void {
  requireOwner(ctx);
  const bankAccount = optionalText(input.bankAccount, 40);
  if (bankAccount && !/^(?=.*\d)[\d -]+$/.test(bankAccount)) throw new AppError('invalid_input');
  const branding = limitsFor(ctx.workspace).branding;
  const bankName = optionalText(input.bankName, 30);
  const bankHolder = optionalText(input.bankHolder, 60);
  const complete = Boolean(bankName && bankAccount && bankHolder);
  const save = db.prepare(
    `UPDATE workspaces SET name = ?, biz_no = ?, ceo_name = ?, contact = ?, bank_name = ?, bank_account = ?, bank_holder = ?, portal_message = ? WHERE id = ?`,
  );
  const values = [
    requireText(input.name, 100),
    optionalText(input.bizNo, 20) ? normalizeBizNo(input.bizNo) : '',
    optionalText(input.ceoName, 60),
    optionalText(input.contact, 100),
    bankName,
    bankAccount,
    bankHolder,
    // 안내 문구는 Business 기능: 다른 요금제에서는 저장돼 있던 값을 그대로 둔다.
    branding ? multilineText(input.portalMessage, 500) : ctx.workspace.portal_message,
    ctx.workspace.id,
  ];
  db.transaction(() => {
    // 이미 보낸 청구서가 입금 계좌 없이 열리는 일을 막는다.
    if (!complete && db.prepare('SELECT 1 FROM invoices WHERE workspace_id = ? AND published_at IS NOT NULL AND paid_at IS NULL AND deleted_at IS NULL').get(ctx.workspace.id)) throw new AppError('bank_in_use');
    save.run(...values);
    logActivity(db, ctx.workspace.id, null, actor, 'settings_updated');
  }).immediate();
}

export function hasBankInfo(w: WorkspaceRow): boolean {
  return Boolean(w.bank_name && w.bank_account && w.bank_holder);
}

export function listFiles(db: Db, workspaceId: string): Partial<Record<FileKind, FileRow>> {
  const rows = db.prepare('SELECT * FROM workspace_files WHERE workspace_id = ?').all(workspaceId) as FileRow[];
  return Object.fromEntries(rows.map((r) => [r.kind, r]));
}

/** Stores (or replaces) a document. The type is decided by magic bytes, never by the client's claim. */
export function uploadFile(db: Db, ctx: AuthContext, actor: Actor, kind: FileKind, file: { name: string; bytes: Uint8Array }): void {
  requireOwner(ctx);
  if (!fileAllowed(ctx.workspace, kind)) throw new AppError('plan_required');
  if (file.bytes.byteLength > MAX_FILE_BYTES) throw new AppError('file_too_large');
  const mime = detectFileType(file.bytes);
  if (!mime || (kind === 'logo' && mime === 'application/pdf')) throw new AppError('file_invalid');
  const key = storageKey(ctx.workspace.id, newId());
  saveFile(key, file.bytes);
  let previous: string | undefined;
  try {
    db.transaction(() => {
      previous = listFiles(db, ctx.workspace.id)[kind]?.storage_key;
      db.prepare('INSERT OR REPLACE INTO workspace_files (workspace_id, kind, storage_key, filename, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        ctx.workspace.id, kind, key, sanitizeFilename(file.name, mime), mime, file.bytes.byteLength, Date.now(),
      );
      logActivity(db, ctx.workspace.id, null, actor, 'file_updated');
    }).immediate();
  } catch (e) {
    deleteFile(key);
    throw e;
  }
  if (previous) deleteFile(previous);
}

export function removeFile(db: Db, ctx: AuthContext, kind: FileKind): void {
  requireOwner(ctx);
  const row = db.prepare('DELETE FROM workspace_files WHERE workspace_id = ? AND kind = ? RETURNING storage_key').get(ctx.workspace.id, kind) as { storage_key: string } | undefined;
  if (!row) throw new AppError('not_found');
  deleteFile(row.storage_key);
}

export function loadFile(db: Db, workspaceId: string, kind: FileKind): { row: FileRow; bytes: Buffer } | null {
  const row = listFiles(db, workspaceId)[kind];
  const bytes = row && readFile(row.storage_key);
  return row && bytes ? { row, bytes } : null;
}
