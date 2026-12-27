import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { MIGRATIONS } from './schema';

export type Db = Database.Database;

const DEFAULT_URL = 'file:./data/sugeummate.db';

/** `file:./data/sugeummate.db` → absolute path. `file::memory:` → `:memory:`. */
export function resolveDbPath(url: string | undefined = process.env.DATABASE_URL): string {
  const raw = (url ?? '').trim() || DEFAULT_URL;
  const p = raw.startsWith('file:') ? raw.slice('file:'.length) : raw;
  return p === ':memory:' ? p : path.resolve(p);
}

export function migrate(db: Db): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let i = current; i < MIGRATIONS.length; i++) {
    const step = MIGRATIONS[i]!;
    db.transaction(() => {
      if (typeof step === 'string') db.exec(step);
      else step(db);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
}

export function openDb(file: string): Db {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

const g = globalThis as unknown as { __sugeumDb?: Db };

/** Lazily opened process-wide connection (never touched at build time). */
export function getDb(): Db {
  return (g.__sugeumDb ??= openDb(resolveDbPath()));
}

export function setDbForTests(db: Db | undefined): void {
  g.__sugeumDb = db;
}
