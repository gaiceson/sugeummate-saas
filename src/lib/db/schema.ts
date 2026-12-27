import type Database from 'better-sqlite3';

type Step = string | ((db: Database.Database) => void);

/** Append-only. `user_version` records how many steps have run. */
export const MIGRATIONS: Step[] = [
  `
  CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    biz_no TEXT NOT NULL DEFAULT '',
    ceo_name TEXT NOT NULL DEFAULT '',
    contact TEXT NOT NULL DEFAULT '',
    bank_name TEXT NOT NULL DEFAULT '',
    bank_account TEXT NOT NULL DEFAULT '',
    bank_holder TEXT NOT NULL DEFAULT '',
    portal_message TEXT NOT NULL DEFAULT '',
    plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro','business')),
    plan_expires_at INTEGER,
    invoice_seq INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','member')),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX users_workspace ON users(workspace_id);

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE invitations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (workspace_id, email)
  );

  CREATE TABLE workspace_files (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('biz_license','bankbook','logo')),
    storage_key TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, kind)
  );

  CREATE TABLE invoices (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    number TEXT NOT NULL,
    client_name TEXT NOT NULL,
    contact_name TEXT NOT NULL DEFAULT '',
    contact_email TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    tax_mode TEXT NOT NULL CHECK (tax_mode IN ('vat_extra','vat_included','withholding')),
    supply_amount INTEGER NOT NULL,
    vat_amount INTEGER NOT NULL,
    withholding_amount INTEGER NOT NULL,
    total_amount INTEGER NOT NULL CHECK (total_amount > 0),
    tax_invoice INTEGER NOT NULL DEFAULT 0,
    issue_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    memo TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft'
      CHECK (status IN ('draft','sent','viewed','tax_requested','payment_reported','paid','overdue')),
    token_version INTEGER NOT NULL DEFAULT 1,
    published_at INTEGER,
    paid_at INTEGER,
    view_count INTEGER NOT NULL DEFAULT 0,
    first_viewed_at INTEGER,
    last_viewed_at INTEGER,
    deleted_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (workspace_id, number)
  );
  CREATE INDEX invoices_list ON invoices(workspace_id, deleted_at, issue_date);
  CREATE INDEX invoices_due ON invoices(status, due_date);

  CREATE TABLE invoice_items (
    invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    quantity_x100 INTEGER NOT NULL,
    unit_price INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    PRIMARY KEY (invoice_id, position)
  );

  CREATE TABLE invoice_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    ip TEXT NOT NULL,
    user_agent TEXT NOT NULL,
    viewed_at INTEGER NOT NULL
  );
  CREATE INDEX invoice_views_invoice ON invoice_views(invoice_id, id);

  CREATE TABLE tax_requests (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    biz_no TEXT NOT NULL,
    company TEXT NOT NULL,
    email TEXT NOT NULL,
    ip TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    issued_at INTEGER
  );
  CREATE UNIQUE INDEX tax_requests_open ON tax_requests(invoice_id) WHERE issued_at IS NULL;
  CREATE INDEX tax_requests_invoice ON tax_requests(invoice_id, created_at);

  CREATE TABLE payment_reports (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    payer_name TEXT NOT NULL,
    paid_at TEXT NOT NULL,
    amount INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','rejected')),
    ip TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX payment_reports_pending ON payment_reports(invoice_id) WHERE state = 'pending';
  CREATE INDEX payment_reports_invoice ON payment_reports(invoice_id, created_at);

  CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    invoice_id TEXT REFERENCES invoices(id) ON DELETE CASCADE,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    ip TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX activity_invoice ON activity(invoice_id, id);

  CREATE TABLE billing_payments (
    payment_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    tier TEXT NOT NULL CHECK (tier IN ('pro','business')),
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','mismatch','refunded')),
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    granted_at INTEGER,
    -- Set by a partial refund: the pass counts up to this moment.
    ended_at INTEGER,
    -- Where the money came from. Test and mock passes stop counting once those modes are switched off.
    source TEXT NOT NULL DEFAULT 'live' CHECK (source IN ('live','test','mock','seed'))
  );
  CREATE INDEX billing_payments_workspace ON billing_payments(workspace_id, created_at);

  CREATE TABLE billing_events (
    event_id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    payment_id TEXT NOT NULL,
    outcome TEXT NOT NULL,
    received_at INTEGER NOT NULL
  );

  CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, window_start INTEGER NOT NULL);
  `,
  // 2: 구글·카카오 간편 로그인
  `
  CREATE TABLE oauth_accounts (
    provider TEXT NOT NULL CHECK (provider IN ('google','kakao')),
    provider_user_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (provider, provider_user_id)
  );
  CREATE INDEX oauth_accounts_user ON oauth_accounts(user_id);
  `,
];
