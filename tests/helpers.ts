import { openDb, type Db } from '@/lib/db';
import { AppError, type ErrorCode } from '@/lib/errors';
import type { PortOnePayment } from '@/lib/billing/portone';
import { DAY_MS, type Tier } from '@/lib/plans';
import { getWorkspace, signup } from '@/lib/services/auth';
import { createInvoice, getInvoice, portalPath, type InvoiceInput } from '@/lib/services/invoices';
import type { AuthContext, InvoiceRow, UserRow } from '@/lib/types';

export const testDb = (): Db => openDb(':memory:');

/** 2027-03-10 12:00 in Korea. */
export const NOW = Date.UTC(2027, 2, 10, 3);
export const DAY = DAY_MS;
export const ACTOR = { label: 'owner', ip: '203.0.113.7' };
export const BIZ_NO = '123-45-67891';

let seq = 0;

export async function makeTenant(db: Db, opts: { tier?: Tier; bank?: boolean } = {}): Promise<AuthContext> {
  seq += 1;
  const { userId, workspaceId } = await signup(db, { email: `owner${seq}@example.com`, password: 'correct horse', name: `대표${seq}`, workspaceName: `사업장${seq}` });
  if (opts.bank !== false) db.prepare(`UPDATE workspaces SET bank_name = '국민은행', bank_account = '123456-78-901234', bank_holder = '홍길동' WHERE id = ?`).run(workspaceId);
  if (opts.tier) setPlan(db, workspaceId, opts.tier);
  return context(db, userId);
}

/** Far-future expiry, so plan checks hold both at NOW and at the real clock. */
export function setPlan(db: Db, workspaceId: string, tier: Tier, expires = Date.UTC(2099, 0, 1)): void {
  db.prepare('UPDATE workspaces SET plan = ?, plan_expires_at = ? WHERE id = ?').run(tier, expires, workspaceId);
}

export function context(db: Db, userId: string): AuthContext {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow;
  return { user, workspace: getWorkspace(db, user.workspace_id)! };
}

export function input(o: Partial<InvoiceInput> = {}): InvoiceInput {
  return { clientName: '오름커머스', contactName: '박서연', contactEmail: '', contactPhone: '', taxMode: 'vat_extra', taxInvoice: true, dueDate: '2027-03-20', memo: '', items: [{ name: '디자인', quantity: '1', unitPrice: '1,000,000' }], ...o };
}

export function issue(db: Db, ctx: AuthContext, o: Partial<InvoiceInput> = {}, now = NOW): { id: string; token: string } {
  const id = createInvoice(db, ctx.workspace.id, ACTOR, input(o), { publish: true, now });
  return { id, token: tokenOf(db, ctx, id) };
}

export const tokenOf = (db: Db, ctx: AuthContext, id: string) => portalPath(db, getInvoice(db, ctx.workspace.id, id)).slice(3);
export const read = (db: Db, id: string) => db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as InvoiceRow;

export function payment(paymentId: string, total: number, o: Partial<PortOnePayment> = {}): PortOnePayment {
  return { id: paymentId, status: 'PAID', storeId: 'store-test', currency: 'KRW', amount: { total }, channel: { type: 'LIVE', key: 'channel-key-test' }, ...o };
}

/** Asserts that `fn` fails with the given AppError code (sync or async). */
export async function expectCode(fn: () => unknown, code: ErrorCode): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (e) {
    caught = e;
  }
  if (!(caught instanceof AppError) || caught.code !== code) throw new Error(`Expected AppError("${code}") but got ${caught === undefined ? 'no error' : String(caught)}`);
}

export const PDF = Buffer.from('%PDF-1.7\n%test');
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
