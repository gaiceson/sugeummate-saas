import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from './db';
import { secretEnv } from './env';

/** SHA-256 hex. Session and invitation tokens are only ever persisted in this form. */
export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Link-signing secret: APP_SECRET when strong enough, otherwise one generated once and kept in the database. */
export function getSecret(db: Db): string {
  const fromEnv = secretEnv('APP_SECRET');
  if (fromEnv.length >= 32) return fromEnv;
  db.prepare(`INSERT OR IGNORE INTO app_meta (key, value) VALUES ('secret', ?)`).run(randomBytes(48).toString('base64url'));
  return (db.prepare(`SELECT value FROM app_meta WHERE key = 'secret'`).get() as { value: string }).value;
}

const sign = (secret: string, id: string, version: number) => createHmac('sha256', secret).update(`invoice:${id}:${version}`).digest('base64url');

/** `<invoiceId>.<HMAC>`: re-derivable for the owner, and bumping `token_version` revokes every earlier link. */
export function signInvoiceToken(secret: string, id: string, version: number): string {
  return `${id}.${sign(secret, id, version)}`;
}

const TOKEN_RE = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

export function parseInvoiceToken(token: string): string | null {
  return TOKEN_RE.exec(token)?.[1] ?? null;
}

export function verifyInvoiceToken(secret: string, token: string, version: number): boolean {
  const m = TOKEN_RE.exec(token);
  return m !== null && safeEqual(m[2]!, sign(secret, m[1]!, version));
}
