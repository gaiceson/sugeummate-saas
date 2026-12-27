import type { Db } from '../db';
import { AppError } from '../errors';
import { newId } from '../ids';
import { logActivity } from '../activity';
import { kstDate, isValidDate } from '../dates';
import { getSecret, parseInvoiceToken, verifyInvoiceToken } from '../tokens';
import { normalizeBizNo, normalizeEmail, requireText } from '../validate';
import { getWorkspace } from './auth';
import { listItems, refreshStatus } from './invoices';
import { fileAllowed, listFiles, loadFile } from './workspace';
import type { FileKind, FileRow, InvoiceRow, ItemRow, WorkspaceRow } from '../types';

/** The invoice a client link points to. Every failure looks the same, so links cannot be probed. */
export function resolvePortal(db: Db, token: string): { invoice: InvoiceRow; workspace: WorkspaceRow } {
  const id = parseInvoiceToken(token);
  const invoice = id && (db.prepare('SELECT * FROM invoices WHERE id = ? AND published_at IS NOT NULL AND deleted_at IS NULL').get(id) as InvoiceRow | undefined);
  if (!invoice || !verifyInvoiceToken(getSecret(db), token, invoice.token_version)) throw new AppError('link_invalid');
  return { invoice, workspace: getWorkspace(db, invoice.workspace_id)! };
}

export interface PortalView {
  invoice: InvoiceRow;
  workspace: WorkspaceRow;
  items: ItemRow[];
  files: Partial<Record<FileKind, FileRow>>;
  pendingReport: boolean;
  openTaxRequest: boolean;
}

export function getPortal(db: Db, token: string): PortalView {
  const { invoice, workspace } = resolvePortal(db, token);
  const files = Object.fromEntries(Object.entries(listFiles(db, workspace.id)).filter(([kind]) => fileAllowed(workspace, kind as FileKind)));
  return {
    invoice,
    workspace,
    items: listItems(db, invoice.id),
    files,
    pendingReport: Boolean(db.prepare(`SELECT 1 FROM payment_reports WHERE invoice_id = ? AND state = 'pending'`).get(invoice.id)),
    openTaxRequest: Boolean(db.prepare('SELECT 1 FROM tax_requests WHERE invoice_id = ? AND issued_at IS NULL').get(invoice.id)),
  };
}

/** Link-preview fetchers: 카카오톡 등에서 링크를 붙여넣기만 해도 접속하므로 열람으로 세지 않는다. */
const PREVIEW_BOT = /bot\b|crawler|spider|kakaotalk-scrap|facebookexternalhit|slackbot|whatsapp|telegrambot|preview|daumoa|yeti/i;

export function isPreviewBot(userAgent: string): boolean {
  return !userAgent || PREVIEW_BOT.test(userAgent);
}

export function recordView(db: Db, invoiceId: string, ip: string, userAgent: string, now: number = Date.now()): void {
  if (isPreviewBot(userAgent)) return;
  db.transaction(() => {
    db.prepare('INSERT INTO invoice_views (invoice_id, ip, user_agent, viewed_at) VALUES (?, ?, ?, ?)').run(invoiceId, ip, userAgent.slice(0, 300), now);
    db.prepare('UPDATE invoices SET view_count = view_count + 1, first_viewed_at = COALESCE(first_viewed_at, ?), last_viewed_at = ? WHERE id = ?').run(now, now, invoiceId);
    refreshStatus(db, invoiceId, now);
  }).immediate();
}

/** 세금계산서 발행 요청. Allowed after payment too: clients often ask only once they have paid. */
export function requestTaxInvoice(db: Db, token: string, input: { bizNo: unknown; company: unknown; email: unknown }, ip: string, now: number = Date.now()): void {
  const bizNo = normalizeBizNo(input.bizNo);
  const company = requireText(input.company, 100);
  const email = normalizeEmail(input.email);
  db.transaction(() => {
    const { invoice } = resolvePortal(db, token);
    if (!invoice.tax_invoice) throw new AppError('invalid_state');
    if (db.prepare('SELECT 1 FROM tax_requests WHERE invoice_id = ? AND issued_at IS NULL').get(invoice.id)) throw new AppError('already_requested');
    db.prepare('INSERT INTO tax_requests (id, invoice_id, biz_no, company, email, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(newId(), invoice.id, bizNo, company, email, ip, now);
    logActivity(db, invoice.workspace_id, invoice.id, { label: company, ip }, 'tax_requested', now);
    refreshStatus(db, invoice.id, now);
  }).immediate();
}

/** `YYYY-MM-DDTHH:mm` as sent by datetime-local, in Korean time and not in the future (one hour of clock slack). */
function parsePaidAt(raw: unknown, now: number): string {
  const v = String(raw ?? '');
  const t = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(v) && isValidDate(v.slice(0, 10)) ? Date.parse(`${v}:00+09:00`) : NaN;
  if (!Number.isFinite(t) || t > now + 3_600_000 || v.slice(0, 10) < kstDate(now - 366 * 86_400_000)) throw new AppError('date_invalid');
  return v.replace('T', ' ');
}

/** 입금 완료 알림 → 입금확인 대기. `amount` is the total the client saw; if the seller changed it meanwhile, they must look again. */
export function reportPayment(db: Db, token: string, input: { payerName: unknown; paidAt: unknown; amount: unknown }, ip: string, now: number = Date.now()): void {
  const payerName = requireText(input.payerName, 60);
  const paidAt = parsePaidAt(input.paidAt, now);
  db.transaction(() => {
    const { invoice } = resolvePortal(db, token);
    if (invoice.paid_at) throw new AppError('invalid_state');
    if (db.prepare(`SELECT 1 FROM payment_reports WHERE invoice_id = ? AND state = 'pending'`).get(invoice.id)) throw new AppError('already_reported');
    if (Number(input.amount) !== invoice.total_amount) throw new AppError('invoice_changed');
    db.prepare('INSERT INTO payment_reports (id, invoice_id, payer_name, paid_at, amount, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(newId(), invoice.id, payerName, paidAt, invoice.total_amount, ip, now);
    logActivity(db, invoice.workspace_id, invoice.id, { label: payerName, ip }, 'payment_reported', now);
    refreshStatus(db, invoice.id, now);
  }).immediate();
}

export function loadPortalFile(db: Db, token: string, kind: FileKind): { row: FileRow; bytes: Buffer } {
  const { workspace } = resolvePortal(db, token);
  const file = fileAllowed(workspace, kind) ? loadFile(db, workspace.id, kind) : null;
  if (!file) throw new AppError('not_found');
  return file;
}
