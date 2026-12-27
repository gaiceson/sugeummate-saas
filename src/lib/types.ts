import type { TaxMode } from './tax';
import type { Plan, Tier } from './plans';

export type Locale = 'ko' | 'en';
export type Role = 'owner' | 'member';

export interface WorkspaceRow {
  id: string;
  name: string;
  biz_no: string;
  ceo_name: string;
  contact: string;
  bank_name: string;
  bank_account: string;
  bank_holder: string;
  portal_message: string;
  plan: Plan;
  plan_expires_at: number | null;
  invoice_seq: number;
  created_at: number;
}

export interface UserRow {
  id: string;
  workspace_id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  created_at: number;
}

export interface AuthContext {
  user: UserRow;
  workspace: WorkspaceRow;
}

export const STATUSES = ['draft', 'sent', 'viewed', 'tax_requested', 'payment_reported', 'paid', 'overdue'] as const;
export type InvoiceStatus = (typeof STATUSES)[number];

export interface InvoiceRow {
  id: string;
  workspace_id: string;
  number: string;
  client_name: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  tax_mode: TaxMode;
  supply_amount: number;
  vat_amount: number;
  withholding_amount: number;
  total_amount: number;
  tax_invoice: 0 | 1;
  issue_date: string;
  due_date: string;
  memo: string;
  status: InvoiceStatus;
  token_version: number;
  published_at: number | null;
  paid_at: number | null;
  view_count: number;
  first_viewed_at: number | null;
  last_viewed_at: number | null;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ItemRow {
  position: number;
  name: string;
  quantity_x100: number;
  unit_price: number;
  amount: number;
}

export interface ViewRow {
  id: number;
  ip: string;
  user_agent: string;
  viewed_at: number;
}

export interface TaxRequestRow {
  id: string;
  invoice_id: string;
  biz_no: string;
  company: string;
  email: string;
  ip: string;
  created_at: number;
  issued_at: number | null;
}

export interface PaymentReportRow {
  id: string;
  invoice_id: string;
  payer_name: string;
  paid_at: string;
  amount: number;
  state: 'pending' | 'confirmed' | 'rejected';
  ip: string;
  created_at: number;
}

export interface ActivityRow {
  id: number;
  actor: string;
  action: string;
  ip: string;
  created_at: number;
}

export type FileKind = 'biz_license' | 'bankbook' | 'logo';
export interface FileRow {
  workspace_id: string;
  kind: FileKind;
  storage_key: string;
  filename: string;
  mime: string;
  size: number;
  created_at: number;
}

export interface BillingPaymentRow {
  payment_id: string;
  workspace_id: string;
  tier: Tier;
  amount: number;
  status: 'pending' | 'paid' | 'failed' | 'mismatch' | 'refunded';
  note: string;
  created_at: number;
  granted_at: number | null;
  ended_at: number | null;
  source: 'live' | 'test' | 'mock' | 'seed';
}
