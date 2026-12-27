import { randomBytes } from 'node:crypto';
import type { Db } from '../db';
import { AppError } from '../errors';
import { allowSignup, type Env } from '../env';
import { newId, newWorkspaceId } from '../ids';
import { logActivity } from '../activity';
import { limitsFor } from '../plans';
import { sha256Hex } from '../tokens';
import { normalizeEmail, requireText } from '../validate';
import { dummyHash, hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, OAUTH_ONLY, verifyPassword } from '../auth/password';
import type { AuthContext, Role, UserRow, WorkspaceRow } from '../types';

export const SESSION_TTL_MS = 30 * 86_400_000;
export const INVITE_TTL_MS = 7 * 86_400_000;

async function prepareUser(db: Db, input: { email: unknown; password: unknown; name: unknown }) {
  const email = normalizeEmail(input.email);
  const name = requireText(input.name, 60);
  const password = typeof input.password === 'string' ? input.password : '';
  if (password.length < MIN_PASSWORD_LENGTH) throw new AppError('password_too_short');
  if (password.length > MAX_PASSWORD_LENGTH) throw new AppError('invalid_input');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new AppError('email_taken');
  return { email, name, passwordHash: await hashPassword(password) };
}

export interface NewUser {
  email: string;
  name: string;
  passwordHash: string;
}

function insertUser(db: Db, workspaceId: string, role: Role, u: NewUser, now: number): string {
  const id = newId();
  try {
    db.prepare('INSERT INTO users (id, workspace_id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, workspaceId, u.email, u.name, u.passwordHash, role, now);
  } catch (e) {
    // Lost a race with a concurrent signup for the same address.
    if (e instanceof Error && /UNIQUE constraint failed: users\.email/.test(e.message)) throw new AppError('email_taken');
    throw e;
  }
  return id;
}

/** A new workspace with `user` as its owner. */
export function createOwner(db: Db, workspaceName: string, user: NewUser, now: number): { userId: string; workspaceId: string } {
  const workspaceId = newWorkspaceId();
  return db.transaction(() => {
    db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(workspaceId, workspaceName, now);
    return { userId: insertUser(db, workspaceId, 'owner', user, now), workspaceId };
  }).immediate();
}

/** Creates a user with their own workspace. `force` bypasses ALLOW_SIGNUP (seed script only). */
export async function signup(
  db: Db,
  input: { email: unknown; password: unknown; name: unknown; workspaceName: unknown },
  opts: { force?: boolean; env?: Env } = {},
): Promise<{ userId: string; workspaceId: string }> {
  if (!opts.force && !allowSignup(opts.env)) throw new AppError('signup_disabled');
  const workspaceName = requireText(input.workspaceName, 100);
  return createOwner(db, workspaceName, await prepareUser(db, input), Date.now());
}

export function getWorkspace(db: Db, id: string): WorkspaceRow | null {
  return (db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id) as WorkspaceRow | undefined) ?? null;
}

/** Team seats belong to Business: when the pass lapses, members (never the owner) are locked out until it is renewed. */
export function isSuspended(user: UserRow, workspace: WorkspaceRow, now: number): boolean {
  return user.role !== 'owner' && !limitsFor(workspace, now).team;
}

/** Unknown email, wrong password and an account without a password are indistinguishable, in message and in timing. */
export async function login(db: Db, emailRaw: unknown, passwordRaw: unknown, now: number = Date.now()): Promise<UserRow> {
  const email = typeof emailRaw === 'string' ? emailRaw.trim().toLowerCase() : '';
  const password = typeof passwordRaw === 'string' ? passwordRaw.slice(0, MAX_PASSWORD_LENGTH + 1) : '';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  const hash = user && user.password_hash !== OAUTH_ONLY ? user.password_hash : null;
  const ok = await verifyPassword(password, hash ?? (await dummyHash()));
  if (!user || !hash || !ok) throw new AppError('invalid_credentials');
  if (isSuspended(user, getWorkspace(db, user.workspace_id)!, now)) throw new AppError('team_suspended');
  return user;
}

/** Only the SHA-256 of the token is stored; the raw token lives solely in the cookie. */
export function createSession(db: Db, userId: string, now: number = Date.now()): { token: string; expiresAt: number } {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(sha256Hex(token), userId, expiresAt, now);
  return { token, expiresAt };
}

export function getSessionContext(db: Db, token: string | undefined, now: number = Date.now()): AuthContext | null {
  if (!token || token.length > 200) return null;
  const user = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?').get(sha256Hex(token), now) as UserRow | undefined;
  if (!user) return null;
  const workspace = getWorkspace(db, user.workspace_id)!;
  return isSuspended(user, workspace, now) ? null : { user, workspace };
}

export function destroySession(db: Db, token: string | undefined): void {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256Hex(token));
}

export function pruneSessions(db: Db, now: number = Date.now()): void {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM invitations WHERE expires_at < ?').run(now);
}

// ── 팀 (Business) ─────────────────────────────────────────────────────

export function requireOwner(ctx: AuthContext): void {
  if (ctx.user.role !== 'owner') throw new AppError('owner_only');
}

export interface InvitationRow {
  id: string;
  email: string;
  expires_at: number;
}

export function listTeam(db: Db, workspaceId: string, now: number = Date.now()): { members: UserRow[]; invitations: InvitationRow[] } {
  return {
    members: db.prepare('SELECT * FROM users WHERE workspace_id = ? ORDER BY created_at').all(workspaceId) as UserRow[],
    invitations: db.prepare('SELECT id, email, expires_at FROM invitations WHERE workspace_id = ? AND expires_at > ? ORDER BY created_at').all(workspaceId, now) as InvitationRow[],
  };
}

/** Returns the raw invitation token; it is shown once and only its hash is kept. Re-inviting replaces the old link. */
export function createInvitation(db: Db, ctx: AuthContext, emailRaw: unknown, now: number = Date.now()): string {
  requireOwner(ctx);
  if (!limitsFor(ctx.workspace, now).team) throw new AppError('plan_required');
  const email = normalizeEmail(emailRaw);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new AppError('email_taken');
  const token = randomBytes(32).toString('base64url');
  db.prepare(
    `INSERT INTO invitations (id, workspace_id, email, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (workspace_id, email) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at`,
  ).run(newId(), ctx.workspace.id, email, sha256Hex(token), now + INVITE_TTL_MS, now);
  return token;
}

export function getInvitation(db: Db, token: string, now: number = Date.now()): { id: string; email: string; workspace: WorkspaceRow } | null {
  const row = db.prepare('SELECT * FROM invitations WHERE token_hash = ? AND expires_at > ?').get(sha256Hex(token.slice(0, 200)), now) as (InvitationRow & { workspace_id: string }) | undefined;
  const workspace = row && getWorkspace(db, row.workspace_id);
  return row && workspace && limitsFor(workspace, now).team ? { id: row.id, email: row.email, workspace } : null;
}

/** Uses the invitation up and creates the member. */
export function consumeInvitation(db: Db, token: string, invite: { id: string; workspace: WorkspaceRow }, user: NewUser, now: number): string {
  if (db.prepare('DELETE FROM invitations WHERE id = ? AND token_hash = ?').run(invite.id, sha256Hex(token)).changes !== 1) throw new AppError('invite_invalid');
  const id = insertUser(db, invite.workspace.id, 'member', user, now);
  logActivity(db, invite.workspace.id, null, { label: user.email, ip: '' }, 'member_joined', now);
  return id;
}

/** Joins the inviting workspace. The address is the invited one, never one supplied by the visitor. */
export async function acceptInvitation(db: Db, token: string, input: { name: unknown; password: unknown }, now: number = Date.now()): Promise<string> {
  const started = Date.now();
  const invite = getInvitation(db, token, now);
  if (!invite) throw new AppError('invite_invalid');
  const user = await prepareUser(db, { ...input, email: invite.email });
  return db.transaction(() => {
    // Hashing takes a while: the invitation and the plan must still be valid when the member is created.
    if (!getInvitation(db, token, now + Date.now() - started)) throw new AppError('invite_invalid');
    return consumeInvitation(db, token, invite, user, now);
  }).immediate();
}

export function revokeInvitation(db: Db, ctx: AuthContext, id: string): void {
  requireOwner(ctx);
  if (db.prepare('DELETE FROM invitations WHERE id = ? AND workspace_id = ?').run(id, ctx.workspace.id).changes !== 1) throw new AppError('not_found');
}

export function removeMember(db: Db, ctx: AuthContext, userId: string): void {
  requireOwner(ctx);
  if (db.prepare(`DELETE FROM users WHERE id = ? AND workspace_id = ? AND role = 'member'`).run(userId, ctx.workspace.id).changes !== 1) throw new AppError('not_found');
  logActivity(db, ctx.workspace.id, null, { label: ctx.user.email, ip: '' }, 'member_removed');
}
