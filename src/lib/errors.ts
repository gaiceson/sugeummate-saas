export const ERROR_CODES = [
  'invalid_input', 'email_invalid', 'password_too_short', 'email_taken', 'signup_disabled', 'invalid_credentials', 'rate_limited',
  'name_required', 'not_found', 'owner_only', 'team_suspended', 'limit_invoices', 'plan_required', 'items_required', 'too_many_items', 'item_invalid',
  'amount_invalid', 'tax_mode_invalid', 'date_invalid', 'biz_no_invalid', 'phone_invalid', 'bank_required', 'bank_in_use', 'tax_issued_locked', 'invalid_state', 'invoice_changed',
  'already_reported', 'already_requested', 'link_invalid', 'file_invalid', 'file_too_large', 'invite_invalid', 'invite_email_mismatch', 'oauth_failed', 'oauth_unverified', 'oauth_email_required', 'oauth_password_needed', 'billing_not_configured',
  'billing_unavailable', 'billing_not_paid', 'billing_mismatch', 'billing_canceled', 'billing_downgrade', 'unknown',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** A user-facing, translatable failure. `code` is a key of `dict.errors`. */
export class AppError extends Error {
  constructor(public readonly code: ErrorCode) {
    super(code);
    this.name = 'AppError';
  }
}

export function isErrorCode(v: unknown): v is ErrorCode {
  return typeof v === 'string' && (ERROR_CODES as readonly string[]).includes(v);
}

export type Result<T> = { ok: true; value: T } | { ok: false; code: ErrorCode };

/** Runs `fn`, converting AppError into a Result. Anything else is a bug and propagates. */
export async function attempt<T>(fn: () => T | Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, code: e.code };
    throw e;
  }
}
