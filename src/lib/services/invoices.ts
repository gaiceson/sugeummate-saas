import type { Db } from '../db';
import { AppError } from '../errors';
import { newId } from '../ids';
import { logActivity, type Actor } from '../activity';
import { isValidDate, kstDate, kstMonth } from '../dates';
import { limitsFor } from '../plans';
import { calcTax, isTaxMode, lineAmount, parseQuantity, parseWon, sumAmounts } from '../tax';
import { getSecret, signInvoiceToken } from '../tokens';
import { multilineText, normalizeEmail, optionalPhone, optionalText, requireText } from '../validate';
import { getWorkspace } from './auth';
import { hasBankInfo } from './workspace';
import type { InvoiceRow, InvoiceStatus, ItemRow, PaymentReportRow, TaxRequestRow, ViewRow } from '../types';

export const MAX_ITEMS = 50;
const SYSTEM: Actor = { label: 'system', ip: '' };

export interface InvoiceInput {
  clientName: unknown;
  contactName: unknown;
  contactEmail: unknown;
  contactPhone: unknown;
  taxMode: unknown;
  taxInvoice: unknown;
  dueDate: unknown;
  memo: unknown;
  items: unknown;
}

function parseItems(raw: unknown): ItemRow[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new AppError('items_required');
  if (raw.length > MAX_ITEMS) throw new AppError('too_many_items');
  return raw.map((r: unknown, position) => {
    const it = (r ?? {}) as Record<string, unknown>;
    const quantity_x100 = parseQuantity(it.quantity);
    const unit_price = parseWon(it.unitPrice);
    if (quantity_x100 === null || unit_price === null) throw new AppError('item_invalid');
    return { position, name: requireText(it.name, 200, 'item_invalid'), quantity_x100, unit_price, amount: lineAmount(quantity_x100, unit_price) };
  });
}

function parseInput(input: InvoiceInput) {
  const clientName = requireText(input.clientName, 100);
  const contactName = optionalText(input.contactName, 60);
  const contactEmail = optionalText(input.contactEmail, 254) ? normalizeEmail(input.contactEmail) : '';
  const contactPhone = optionalPhone(input.contactPhone);
  if (!isTaxMode(input.taxMode)) throw new AppError('tax_mode_invalid');
  const dueDate = String(input.dueDate ?? '');
  if (!isValidDate(dueDate)) throw new AppError('date_invalid');
  const items = parseItems(input.items);
  const sum = sumAmounts(items.map((i) => i.amount));
  if (!sum) throw new AppError('amount_invalid');
  const tax = calcTax(sum, input.taxMode);
  if (tax.total <= 0) throw new AppError('amount_invalid');
  // 3.3% 원천징수 대상(면세 인적용역)은 세금계산서 발행 대상이 아니다.
  const taxInvoice = input.taxMode !== 'withholding' && Boolean(input.taxInvoice) ? 1 : 0;
  return { clientName, contactName, contactEmail, contactPhone, taxMode: input.taxMode, taxInvoice, dueDate, memo: multilineText(input.memo, 2000), items, tax };
}

function saveItems(db: Db, invoiceId: string, items: ItemRow[]): void {
  db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invoiceId);
  const stmt = db.prepare('INSERT INTO invoice_items (invoice_id, position, name, quantity_x100, unit_price, amount) VALUES (?, ?, ?, ?, ?, ?)');
  for (const i of items) stmt.run(invoiceId, i.position, i.name, i.quantity_x100, i.unit_price, i.amount);
}

export function getInvoice(db: Db, workspaceId: string, id: string): InvoiceRow {
  const row = db.prepare('SELECT * FROM invoices WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL').get(id, workspaceId) as InvoiceRow | undefined;
  if (!row) throw new AppError('not_found');
  return row;
}

export function listItems(db: Db, invoiceId: string): ItemRow[] {
  return db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY position').all(invoiceId) as ItemRow[];
}

// ── 상태 ──────────────────────────────────────────────────────────────

/**
 * The one place that decides a status. Everything else records facts (published, viewed, reported, …)
 * and calls `refreshStatus`, so no sequence of events can leave a status that contradicts them.
 */
export function deriveStatus(f: { published: boolean; paid: boolean; reported: boolean; dueDate: string; taxOpen: boolean; viewed: boolean }, today: string): InvoiceStatus {
  if (!f.published) return 'draft';
  if (f.paid) return 'paid';
  if (f.reported) return 'payment_reported';
  if (f.dueDate < today) return 'overdue';
  if (f.taxOpen) return 'tax_requested';
  return f.viewed ? 'viewed' : 'sent';
}

export function refreshStatus(db: Db, id: string, now: number = Date.now()): InvoiceStatus {
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as InvoiceRow;
  const status = deriveStatus(
    {
      published: inv.published_at !== null,
      paid: inv.paid_at !== null,
      reported: Boolean(db.prepare(`SELECT 1 FROM payment_reports WHERE invoice_id = ? AND state = 'pending'`).get(id)),
      dueDate: inv.due_date,
      taxOpen: Boolean(db.prepare('SELECT 1 FROM tax_requests WHERE invoice_id = ? AND issued_at IS NULL').get(id)),
      viewed: inv.view_count > 0,
    },
    kstDate(now),
  );
  if (status !== inv.status) {
    db.prepare('UPDATE invoices SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
    if (status === 'overdue') logActivity(db, inv.workspace_id, id, SYSTEM, 'overdue', now);
  }
  return status;
}

/** 만기가 지난 청구 건을 연체로 전환한다. Run by the daily cron and, scoped to one workspace, whenever a dashboard is opened. */
export function markOverdue(db: Db, now: number = Date.now(), workspaceId?: string): number {
  return db.transaction(() => {
    const rows = db
      .prepare(`SELECT id FROM invoices WHERE status IN ('sent','viewed','tax_requested') AND due_date < ? AND deleted_at IS NULL${workspaceId ? ' AND workspace_id = ?' : ''}`)
      .all(...(workspaceId ? [kstDate(now), workspaceId] : [kstDate(now)])) as { id: string }[];
    return rows.filter((r) => refreshStatus(db, r.id, now) === 'overdue').length;
  }).immediate();
}

// ── 작성·발행 ──────────────────────────────────────────────────────────

export function countActive(db: Db, workspaceId: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM invoices WHERE workspace_id = ? AND deleted_at IS NULL AND paid_at IS NULL`).get(workspaceId) as { n: number }).n;
}

function requireCapacity(db: Db, workspaceId: string, now: number): void {
  if (countActive(db, workspaceId) >= limitsFor(getWorkspace(db, workspaceId)!, now).activeInvoices) throw new AppError('limit_invoices');
}

export function createInvoice(db: Db, workspaceId: string, actor: Actor, raw: InvoiceInput, opts: { publish?: boolean; now?: number } = {}): string {
  const now = opts.now ?? Date.now();
  const v = parseInput(raw);
  return db.transaction(() => {
    requireCapacity(db, workspaceId, now);
    const { invoice_seq } = db.prepare('UPDATE workspaces SET invoice_seq = invoice_seq + 1 WHERE id = ? RETURNING invoice_seq').get(workspaceId) as { invoice_seq: number };
    const id = newId();
    db.prepare(
      `INSERT INTO invoices (id, workspace_id, number, client_name, contact_name, contact_email, contact_phone, tax_mode, supply_amount, vat_amount, withholding_amount, total_amount, tax_invoice, issue_date, due_date, memo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, workspaceId, `SM-${String(invoice_seq).padStart(4, '0')}`, v.clientName, v.contactName, v.contactEmail, v.contactPhone, v.taxMode, v.tax.supply, v.tax.vat, v.tax.withholding, v.tax.total, v.taxInvoice, kstDate(now), v.dueDate, v.memo, now, now);
    saveItems(db, id, v.items);
    logActivity(db, workspaceId, id, actor, 'created', now);
    if (opts.publish) publishInvoice(db, workspaceId, actor, id, now);
    return id;
  }).immediate();
}

export function isEditable(inv: InvoiceRow): boolean {
  return inv.status !== 'paid' && inv.status !== 'payment_reported';
}

/**
 * Returns true when the edit replaced the client link: after a change of client on a published invoice,
 * the previous client must not be able to open what is now somebody else's invoice.
 */
export function updateInvoice(db: Db, workspaceId: string, actor: Actor, id: string, raw: InvoiceInput, opts: { publish?: boolean; now?: number } = {}): boolean {
  const now = opts.now ?? Date.now();
  const v = parseInput(raw);
  return db.transaction(() => {
    const inv = getInvoice(db, workspaceId, id);
    if (!isEditable(inv)) throw new AppError('invalid_state');
    const newClient = v.clientName !== inv.client_name;
    const relinked = newClient && inv.published_at !== null;
    if (inv.published_at && v.dueDate !== inv.due_date && v.dueDate < inv.issue_date) throw new AppError('date_invalid');
    // 이미 발행한 세금계산서와 장부(CSV)가 어긋나지 않게 한다. 마감일과 메모는 계속 고칠 수 있다.
    const billing = newClient || v.taxMode !== inv.tax_mode || v.taxInvoice !== inv.tax_invoice || v.tax.supply !== inv.supply_amount || v.tax.vat !== inv.vat_amount || v.tax.total !== inv.total_amount;
    if (billing && db.prepare('SELECT 1 FROM tax_requests WHERE invoice_id = ? AND issued_at IS NOT NULL').get(id)) throw new AppError('tax_issued_locked');
    db.prepare(
      `UPDATE invoices SET client_name = ?, contact_name = ?, contact_email = ?, contact_phone = ?, tax_mode = ?, supply_amount = ?, vat_amount = ?, withholding_amount = ?, total_amount = ?, tax_invoice = ?, due_date = ?, memo = ?, updated_at = ? WHERE id = ?`,
    ).run(v.clientName, v.contactName, v.contactEmail, v.contactPhone, v.taxMode, v.tax.supply, v.tax.vat, v.tax.withholding, v.tax.total, v.taxInvoice, v.dueDate, v.memo, now, id);
    // 세금계산서를 발행하지 않거나 다른 거래처의 청구로 바뀌면 미처리 발행 요청도 사라진다.
    if (!v.taxInvoice || newClient) db.prepare('DELETE FROM tax_requests WHERE invoice_id = ? AND issued_at IS NULL').run(id);
    saveItems(db, id, v.items);
    logActivity(db, workspaceId, id, actor, 'updated', now);
    if (relinked) reissueLink(db, workspaceId, actor, id);
    if (opts.publish && !inv.published_at) publishInvoice(db, workspaceId, actor, id, now);
    else refreshStatus(db, id, now);
    return relinked;
  }).immediate();
}

/** 작성중 → 청구발송. Needs a bank account to pay into and a due date that has not passed yet. */
export function publishInvoice(db: Db, workspaceId: string, actor: Actor, id: string, now: number = Date.now()): void {
  db.transaction(() => {
    const inv = getInvoice(db, workspaceId, id);
    if (inv.published_at) throw new AppError('invalid_state');
    if (!hasBankInfo(getWorkspace(db, workspaceId)!)) throw new AppError('bank_required');
    if (inv.due_date < kstDate(now)) throw new AppError('date_invalid');
    db.prepare('UPDATE invoices SET published_at = ?, issue_date = ?, updated_at = ? WHERE id = ?').run(now, kstDate(now), now, id);
    logActivity(db, workspaceId, id, actor, 'published', now);
    refreshStatus(db, id, now);
  }).immediate();
}

export function portalPath(db: Db, inv: InvoiceRow): string {
  return `/p/${signInvoiceToken(getSecret(db), inv.id, inv.token_version)}`;
}

/** Revokes the current client link and issues a new one. */
export function reissueLink(db: Db, workspaceId: string, actor: Actor, id: string): void {
  const inv = getInvoice(db, workspaceId, id);
  if (!inv.published_at) throw new AppError('invalid_state');
  db.prepare('UPDATE invoices SET token_version = token_version + 1 WHERE id = ?').run(id);
  logActivity(db, workspaceId, id, actor, 'link_reissued');
}

// ── 입금·세금계산서 처리 ─────────────────────────────────────────────────

/**
 * `ref` is the id of the report or request the page was showing ('' for none). If another tab, a teammate or
 * the client changed it meanwhile, the action is refused rather than applied to something nobody looked at.
 */
function requireSeen(current: { id: string } | undefined, ref: string | undefined): void {
  if (ref !== undefined && (current?.id ?? '') !== ref) throw new AppError('invalid_state');
}

const pendingReport = (db: Db, id: string) => db.prepare(`SELECT id FROM payment_reports WHERE invoice_id = ? AND state = 'pending'`).get(id) as { id: string } | undefined;

export function markPaid(db: Db, workspaceId: string, actor: Actor, id: string, now: number = Date.now(), ref?: string): void {
  db.transaction(() => {
    const inv = getInvoice(db, workspaceId, id);
    if (!inv.published_at || inv.paid_at) throw new AppError('invalid_state');
    requireSeen(pendingReport(db, id), ref);
    db.prepare(`UPDATE payment_reports SET state = 'confirmed' WHERE invoice_id = ? AND state = 'pending'`).run(id);
    db.prepare('UPDATE invoices SET paid_at = ? WHERE id = ?').run(now, id);
    logActivity(db, workspaceId, id, actor, 'paid', now);
    refreshStatus(db, id, now);
  }).immediate();
}

/** 입금완료를 잘못 눌렀을 때 되돌린다. The invoice becomes active again, so the plan limit applies. */
export function reopenInvoice(db: Db, workspaceId: string, actor: Actor, id: string, now: number = Date.now()): void {
  db.transaction(() => {
    const inv = getInvoice(db, workspaceId, id);
    if (!inv.paid_at) throw new AppError('invalid_state');
    requireCapacity(db, workspaceId, now);
    if (!hasBankInfo(getWorkspace(db, workspaceId)!)) throw new AppError('bank_required');
    db.prepare('UPDATE invoices SET paid_at = NULL WHERE id = ?').run(id);
    // 거래처의 입금 알림도 확인 전으로 돌아간다. Every reopen does this, so at most one report is ever confirmed.
    db.prepare(`UPDATE payment_reports SET state = 'pending' WHERE invoice_id = ? AND state = 'confirmed'`).run(id);
    logActivity(db, workspaceId, id, actor, 'reopened', now);
    refreshStatus(db, id, now);
  }).immediate();
}

/** 통장에 입금이 확인되지 않은 알림을 반려한다. */
export function rejectReport(db: Db, workspaceId: string, actor: Actor, id: string, now: number = Date.now(), ref?: string): void {
  db.transaction(() => {
    getInvoice(db, workspaceId, id);
    requireSeen(pendingReport(db, id), ref);
    if (db.prepare(`UPDATE payment_reports SET state = 'rejected' WHERE invoice_id = ? AND state = 'pending'`).run(id).changes === 0) throw new AppError('invalid_state');
    logActivity(db, workspaceId, id, actor, 'report_rejected', now);
    refreshStatus(db, id, now);
  }).immediate();
}

/** What a page showing a tax request hands back as `ref`: the request together with the amounts it was issued for. */
export function taxRef(inv: InvoiceRow, request: { id: string }): string {
  return `${request.id}:${inv.supply_amount}:${inv.vat_amount}`;
}

export function markTaxIssued(db: Db, workspaceId: string, actor: Actor, id: string, now: number = Date.now(), ref?: string): void {
  db.transaction(() => {
    const inv = getInvoice(db, workspaceId, id);
    const open = db.prepare('SELECT id FROM tax_requests WHERE invoice_id = ? AND issued_at IS NULL').get(id) as { id: string } | undefined;
    requireSeen(open && { id: taxRef(inv, open) }, ref);
    if (db.prepare('UPDATE tax_requests SET issued_at = ? WHERE invoice_id = ? AND issued_at IS NULL').run(now, id).changes === 0) throw new AppError('invalid_state');
    logActivity(db, workspaceId, id, actor, 'tax_issued', now);
    refreshStatus(db, id, now);
  }).immediate();
}

/** Soft delete: the client link stops working at once. Paid invoices are bookkeeping records and stay. */
export function deleteInvoice(db: Db, workspaceId: string, actor: Actor, id: string, now: number = Date.now()): void {
  db.transaction(() => {
    const inv = getInvoice(db, workspaceId, id);
    if (inv.paid_at) throw new AppError('invalid_state');
    db.prepare('UPDATE invoices SET deleted_at = ? WHERE id = ?').run(now, id);
    logActivity(db, workspaceId, id, actor, 'deleted', now);
  }).immediate();
}

// ── 조회 ──────────────────────────────────────────────────────────────

export interface InvoiceDetail {
  invoice: InvoiceRow;
  items: ItemRow[];
  views: ViewRow[];
  taxRequests: TaxRequestRow[];
  reports: PaymentReportRow[];
}

export function getInvoiceDetail(db: Db, workspaceId: string, id: string): InvoiceDetail {
  const invoice = getInvoice(db, workspaceId, id);
  return {
    invoice,
    items: listItems(db, id),
    views: db.prepare('SELECT * FROM invoice_views WHERE invoice_id = ? ORDER BY id DESC LIMIT 50').all(id) as ViewRow[],
    taxRequests: db.prepare('SELECT * FROM tax_requests WHERE invoice_id = ? ORDER BY created_at DESC').all(id) as TaxRequestRow[],
    reports: db.prepare('SELECT * FROM payment_reports WHERE invoice_id = ? ORDER BY created_at DESC').all(id) as PaymentReportRow[],
  };
}

export interface InvoiceFilter {
  status?: InvoiceStatus | 'unpaid';
  from?: string;
  to?: string;
  q?: string;
}

const UNPAID = `status IN ('sent','viewed','tax_requested','payment_reported','overdue')`;

function where(workspaceId: string, f: InvoiceFilter): { sql: string; params: unknown[] } {
  const sql = ['workspace_id = ?', 'deleted_at IS NULL'];
  const params: unknown[] = [workspaceId];
  if (f.status === 'unpaid') sql.push(UNPAID);
  else if (f.status) {
    sql.push('status = ?');
    params.push(f.status);
  }
  if (f.from) {
    sql.push('issue_date >= ?');
    params.push(f.from);
  }
  if (f.to) {
    sql.push('issue_date <= ?');
    params.push(f.to);
  }
  if (f.q) {
    sql.push(`(client_name LIKE ? ESCAPE '\\' OR number LIKE ? ESCAPE '\\' OR contact_name LIKE ? ESCAPE '\\')`);
    const like = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like, like);
  }
  return { sql: sql.join(' AND '), params };
}

export function listInvoices(db: Db, workspaceId: string, f: InvoiceFilter = {}, page?: { limit: number; offset: number }): { rows: InvoiceRow[]; total: number } {
  const w = where(workspaceId, f);
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM invoices WHERE ${w.sql}`).get(...w.params) as { total: number };
  const rows = db.prepare(`SELECT * FROM invoices WHERE ${w.sql} ORDER BY created_at DESC, number DESC LIMIT ? OFFSET ?`).all(...w.params, page?.limit ?? -1, page?.offset ?? 0) as InvoiceRow[];
  return { rows, total };
}

export interface Progress {
  published: boolean;
  viewed: boolean;
  paid: boolean;
  /** The newest issued invoice still waiting for payment, else the newest issued one. */
  latestId: string | null;
}

/** 이용 가이드의 체크리스트. A step once done stays done, so deleted invoices count too, but are never linked to. */
export function getProgress(db: Db, workspaceId: string): Progress {
  const s = db
    .prepare('SELECT MAX(published_at IS NOT NULL) AS published, MAX(view_count > 0 OR paid_at IS NOT NULL) AS viewed, MAX(paid_at IS NOT NULL) AS paid FROM invoices WHERE workspace_id = ?')
    .get(workspaceId) as { published: number | null; viewed: number | null; paid: number | null };
  const latest = db
    .prepare('SELECT id FROM invoices WHERE workspace_id = ? AND deleted_at IS NULL AND published_at IS NOT NULL ORDER BY paid_at IS NOT NULL, published_at DESC LIMIT 1')
    .get(workspaceId) as { id: string } | undefined;
  return { published: s.published === 1, viewed: s.viewed === 1, paid: s.paid === 1, latestId: latest?.id ?? null };
}

export interface Summary {
  billed: number;
  collected: number;
  unpaid: number;
  overdueCount: number;
  overdueAmount: number;
  vat: number;
  withholding: number;
}

/** 이번 달(한국 시각) 청구·입금·예상 세액과, 기간과 무관한 전체 미수금·연체. */
export function getSummary(db: Db, workspaceId: string, now: number = Date.now()): Summary {
  const m = kstMonth(now);
  return db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN published_at >= @start AND published_at < @end THEN total_amount END), 0) AS billed,
         COALESCE(SUM(CASE WHEN paid_at >= @start AND paid_at < @end THEN total_amount END), 0) AS collected,
         COALESCE(SUM(CASE WHEN ${UNPAID} THEN total_amount END), 0) AS unpaid,
         COALESCE(SUM(status = 'overdue'), 0) AS overdueCount,
         COALESCE(SUM(CASE WHEN status = 'overdue' THEN total_amount END), 0) AS overdueAmount,
         COALESCE(SUM(CASE WHEN published_at >= @start AND published_at < @end THEN vat_amount END), 0) AS vat,
         COALESCE(SUM(CASE WHEN published_at >= @start AND published_at < @end THEN withholding_amount END), 0) AS withholding
       FROM invoices WHERE workspace_id = @ws AND deleted_at IS NULL`,
    )
    .get({ ws: workspaceId, start: m.start, end: m.end }) as Summary;
}
