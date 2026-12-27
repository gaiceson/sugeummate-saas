import 'server-only';
import { notFound } from 'next/navigation';
import { AppError } from './errors';

/** Runs a lookup for a page; a missing (or another tenant's) item is a 404. */
export function orNotFound<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof AppError && (e.code === 'not_found' || e.code === 'link_invalid')) notFound();
    throw e;
  }
}
