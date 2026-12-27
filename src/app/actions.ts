'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { getDb, type Db } from '@/lib/db';
import { AppError, attempt, type ErrorCode } from '@/lib/errors';
import { getAppUrl } from '@/lib/env';
import { hit } from '@/lib/rate-limit';
import { LINK_COOKIE, LINK_PATH, openLink } from '@/lib/oauth/state';
import { loginError, withNotice } from '@/lib/oauth/url';
import { getSecret, parseInvoiceToken } from '@/lib/tokens';
import { field } from '@/lib/validate';
import type { Dict } from '@/lib/i18n';
import type { Actor } from '@/lib/activity';
import { actorOf, clearSessionCookie, requestIp, requireAuth, SESSION_COOKIE, setSessionCookie } from '@/lib/auth/current';
import { acceptInvitation, createInvitation, createSession, destroySession, login, removeMember, revokeInvitation, signup } from '@/lib/services/auth';
import { linkWithPassword } from '@/lib/services/oauth';
import { createInvoice, deleteInvoice, markPaid, markTaxIssued, publishInvoice, rejectReport, reissueLink, reopenInvoice, updateInvoice } from '@/lib/services/invoices';
import { reportPayment, requestTaxInvoice } from '@/lib/services/portal';
import { isFileKind, MAX_FILE_BYTES, removeFile, updateSettings, uploadFile } from '@/lib/services/workspace';

type FlashKey = keyof Dict['flash'];

function fail(path: string, code: ErrorCode): never {
  redirect(`${path}?error=${code}`);
}

function done(path: string, flash: FlashKey): never {
  revalidatePath('/dashboard', 'layout');
  redirect(`${path}?ok=${flash}`);
}

const invoicePage = (id: string) => `/dashboard/invoices/${encodeURIComponent(id)}`;

// ── 계정 ──────────────────────────────────────────────────────────────

export async function signupAction(form: FormData): Promise<void> {
  const db = getDb();
  if (!hit(db, 'signupIp', await requestIp()).ok) fail('/signup', 'rate_limited');
  const res = await attempt(() => signup(db, { email: field(form, 'email'), password: field(form, 'password'), name: field(form, 'name'), workspaceName: field(form, 'workspaceName') }));
  if (!res.ok) fail('/signup', res.code);
  await setSessionCookie(createSession(db, res.value.userId).token);
  redirect('/dashboard');
}

export async function loginAction(form: FormData): Promise<void> {
  const db = getDb();
  const email = field(form, 'email').trim().toLowerCase().slice(0, 254);
  // Both limits are always charged, so neither one IP nor one mailbox can be brute-forced.
  const byIp = hit(db, 'loginIp', await requestIp());
  const byEmail = hit(db, 'loginEmail', email);
  if (!byIp.ok || !byEmail.ok) fail('/login', 'rate_limited');
  const res = await attempt(() => login(db, email, field(form, 'password')));
  if (!res.ok) fail('/login', res.code);
  await setSessionCookie(createSession(db, res.value.id).token);
  redirect('/dashboard');
}

/** Second step of a first Google/Kakao login to an account that has a password. */
export async function linkOAuthAction(form: FormData): Promise<void> {
  const db = getDb();
  const jar = await cookies();
  const link = openLink(getSecret(db), jar.get(LINK_COOKIE)?.value);
  if (!link) redirect(loginError('oauth_failed'));
  if (field(form, 'attempt') !== link.id) fail(LINK_PATH, 'oauth_failed');
  // The same limits as the login form: this is another place to guess a password.
  const byIp = hit(db, 'loginIp', await requestIp());
  const byEmail = hit(db, 'loginEmail', link.profile.email);
  if (!byIp.ok || !byEmail.ok) fail(LINK_PATH, 'rate_limited');
  const res = await attempt(() => linkWithPassword(db, link.profile, field(form, 'password'), { invite: link.invite }));
  if (!res.ok) fail(res.code.startsWith('invite_') ? `/invite/${link.invite}` : LINK_PATH, res.code);
  jar.set(LINK_COOKIE, '', { path: LINK_PATH, maxAge: 0 });
  await setSessionCookie(createSession(db, res.value.userId).token);
  redirect(withNotice(link.next, res.value.notice));
}

export async function logoutAction(): Promise<void> {
  destroySession(getDb(), (await cookies()).get(SESSION_COOKIE)?.value);
  await clearSessionCookie();
  redirect('/login');
}

export async function acceptInviteAction(form: FormData): Promise<void> {
  const db = getDb();
  const token = field(form, 'token');
  const page = `/invite/${encodeURIComponent(token)}`;
  if (!hit(db, 'inviteIp', await requestIp()).ok) fail(page, 'rate_limited');
  const res = await attempt(() => acceptInvitation(db, token, { name: field(form, 'name'), password: field(form, 'password') }));
  if (!res.ok) fail(page, res.code);
  await setSessionCookie(createSession(db, res.value).token);
  redirect('/dashboard');
}

// ── 청구서 ─────────────────────────────────────────────────────────────

export interface SaveState {
  error: ErrorCode | null;
  /** Changes on every successful save, so the form can say so again. */
  saved?: number;
}

/** Errors are returned, not redirected, so the builder keeps everything that was typed. */
export async function saveInvoiceAction(_prev: SaveState, form: FormData): Promise<SaveState> {
  const ctx = await requireAuth();
  const actor = await actorOf(ctx);
  const id = field(form, 'id');
  const publish = field(form, 'intent') === 'publish';
  let relinked = false;
  const res = await attempt(() => {
    let items: unknown;
    try {
      items = JSON.parse(field(form, 'items'));
    } catch {
      throw new AppError('invalid_input');
    }
    const input = {
      clientName: field(form, 'clientName'),
      contactName: field(form, 'contactName'),
      contactEmail: field(form, 'contactEmail'),
      contactPhone: field(form, 'contactPhone'),
      taxMode: field(form, 'taxMode'),
      taxInvoice: field(form, 'taxInvoice') === 'on',
      dueDate: field(form, 'dueDate'),
      memo: field(form, 'memo'),
      items,
    };
    if (!id) return createInvoice(getDb(), ctx.workspace.id, actor, input, { publish });
    relinked = updateInvoice(getDb(), ctx.workspace.id, actor, id, input, { publish });
    return id;
  });
  if (!res.ok) return { error: res.code };
  done(invoicePage(res.value), relinked ? 'relinked' : publish ? 'published' : id ? 'saved' : 'created');
}

type InvoiceOp = (db: Db, workspaceId: string, actor: Actor, id: string, now: number, seen: string) => void;
const INVOICE_OPS: Record<string, [InvoiceOp, FlashKey]> = {
  publish: [publishInvoice, 'published'],
  reissue: [(db, workspaceId, actor, id) => reissueLink(db, workspaceId, actor, id), 'reissued'],
  paid: [markPaid, 'paid'],
  reopen: [reopenInvoice, 'reopened'],
  reject: [rejectReport, 'rejected'],
  issued: [markTaxIssued, 'issued'],
  delete: [deleteInvoice, 'deleted'],
};

export async function invoiceAction(form: FormData): Promise<void> {
  const ctx = await requireAuth();
  const actor = await actorOf(ctx);
  const id = field(form, 'id');
  const name = field(form, 'op');
  const op = Object.hasOwn(INVOICE_OPS, name) ? INVOICE_OPS[name] : undefined;
  if (!op) fail(invoicePage(id), 'invalid_input');
  const res = await attempt(() => op[0](getDb(), ctx.workspace.id, actor, id, Date.now(), field(form, 'seen')));
  if (!res.ok) fail(res.code === 'not_found' ? '/dashboard' : invoicePage(id), res.code);
  done(name === 'delete' ? '/dashboard' : invoicePage(id), op[1]);
}

// ── 사업장·팀 ───────────────────────────────────────────────────────────

export async function settingsAction(_prev: SaveState, form: FormData): Promise<SaveState> {
  const ctx = await requireAuth();
  const actor = await actorOf(ctx);
  const f = (name: string) => field(form, name);
  const res = await attempt(() =>
    updateSettings(getDb(), ctx, actor, { name: f('name'), bizNo: f('bizNo'), ceoName: f('ceoName'), contact: f('contact'), bankName: f('bankName'), bankAccount: f('bankAccount'), bankHolder: f('bankHolder'), portalMessage: f('portalMessage') }),
  );
  if (!res.ok) return { error: res.code };
  revalidatePath('/dashboard', 'layout');
  return { error: null, saved: Date.now() };
}

export async function uploadAction(form: FormData): Promise<void> {
  const ctx = await requireAuth();
  const actor = await actorOf(ctx);
  const res = await attempt(async () => {
    const kind = field(form, 'kind');
    const file = form.get('file');
    if (!isFileKind(kind) || !(file instanceof File) || file.size === 0) throw new AppError('file_invalid');
    if (file.size > MAX_FILE_BYTES) throw new AppError('file_too_large');
    uploadFile(getDb(), ctx, actor, kind, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  });
  if (!res.ok) fail('/dashboard/settings', res.code);
  done('/dashboard/settings', 'saved');
}

export async function removeFileAction(form: FormData): Promise<void> {
  const ctx = await requireAuth();
  const res = await attempt(() => {
    const kind = field(form, 'kind');
    if (!isFileKind(kind)) throw new AppError('not_found');
    removeFile(getDb(), ctx, kind);
  });
  if (!res.ok) fail('/dashboard/settings', res.code);
  done('/dashboard/settings', 'deleted');
}

export interface InviteState extends SaveState {
  link?: string;
}

export async function inviteAction(_prev: InviteState, form: FormData): Promise<InviteState> {
  const ctx = await requireAuth();
  const res = await attempt(() => createInvitation(getDb(), ctx, field(form, 'email')));
  if (!res.ok) return { error: res.code };
  revalidatePath('/dashboard/team');
  return { error: null, link: `${getAppUrl()}/invite/${res.value}` };
}

export async function teamAction(form: FormData): Promise<void> {
  const ctx = await requireAuth();
  const id = field(form, 'id');
  const res = await attempt(() => (field(form, 'op') === 'revoke' ? revokeInvitation(getDb(), ctx, id) : removeMember(getDb(), ctx, id)));
  if (!res.ok) fail('/dashboard/team', res.code);
  done('/dashboard/team', 'deleted');
}

// ── 거래처 포털 (로그인 없음) ─────────────────────────────────────────────

async function portalSubmit(form: FormData, flash: FlashKey, run: (token: string, ip: string) => void): Promise<never> {
  const db = getDb();
  const token = field(form, 'token');
  const page = `/p/${encodeURIComponent(token)}`;
  const ip = await requestIp();
  const invoiceId = parseInvoiceToken(token);
  if (!hit(db, 'portalIp', ip).ok || (invoiceId && !hit(db, 'portalInvoice', invoiceId).ok)) fail(page, 'rate_limited');
  const res = await attempt(() => run(token, ip));
  if (!res.ok) fail(page, res.code);
  redirect(`${page}?ok=${flash}`);
}

export async function reportPaymentAction(form: FormData): Promise<void> {
  await portalSubmit(form, 'reported', (token, ip) => reportPayment(getDb(), token, { payerName: field(form, 'payerName'), paidAt: field(form, 'paidAt'), amount: field(form, 'amount') }, ip));
}

export async function requestTaxAction(form: FormData): Promise<void> {
  await portalSubmit(form, 'requested', (token, ip) => requestTaxInvoice(getDb(), token, { bizNo: field(form, 'bizNo'), company: field(form, 'company'), email: field(form, 'email') }, ip));
}
