import { randomBytes, randomInt } from 'node:crypto';

/** 128-bit URL-safe random identifier (22 chars, alphabet [A-Za-z0-9_-]). */
export function newId(): string {
  return randomBytes(16).toString('base64url');
}

const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * 10-character workspace id. Deliberately short: KICC caps a payment id at 40 characters and
 * `sugeum_{workspaceId}_business_{13-digit ms}` has to fit exactly.
 */
export function newWorkspaceId(): string {
  return Array.from({ length: 10 }, () => ALNUM[randomInt(ALNUM.length)]).join('');
}
