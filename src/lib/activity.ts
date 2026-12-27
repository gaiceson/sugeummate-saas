import type { Db } from './db';
import type { ActivityRow } from './types';

export interface Actor {
  label: string;
  ip: string;
}

/** Keys of `dict.activity`. */
export type ActivityAction =
  | 'created' | 'updated' | 'published' | 'link_reissued' | 'tax_requested' | 'tax_issued' | 'payment_reported' | 'report_rejected' | 'paid' | 'reopened' | 'overdue' | 'deleted'
  | 'settings_updated' | 'file_updated' | 'member_joined' | 'member_removed' | 'pass_granted' | 'pass_revoked';

export function logActivity(db: Db, workspaceId: string, invoiceId: string | null, actor: Actor, action: ActivityAction, now: number = Date.now()): void {
  db.prepare('INSERT INTO activity (workspace_id, invoice_id, actor, action, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(workspaceId, invoiceId, actor.label.slice(0, 200), action, actor.ip, now);
}

export function listActivity(db: Db, workspaceId: string, invoiceId: string): ActivityRow[] {
  return db.prepare('SELECT * FROM activity WHERE workspace_id = ? AND invoice_id = ? ORDER BY id DESC LIMIT 100').all(workspaceId, invoiceId) as ActivityRow[];
}
