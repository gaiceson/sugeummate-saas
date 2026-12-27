import { isErrorCode } from '@/lib/errors';
import type { Dict } from '@/lib/i18n';

export type SearchParams = Record<string, string | string[] | undefined>;

export function param(params: SearchParams, name: string): string {
  const v = params[name];
  return typeof v === 'string' ? v : '';
}

export function ErrorText({ children }: { children: string }) {
  return (
    <p className="flash flash-error" role="alert" data-testid="flash-error">
      {children}
    </p>
  );
}

export function OkText({ children }: { children: string }) {
  return (
    <p className="flash flash-ok" role="status" data-testid="flash-ok">
      {children}
    </p>
  );
}

/** The `?ok=` / `?error=` result of the previous form, in the current language. */
export function Flash({ d, params }: { d: Dict; params: SearchParams }) {
  const [ok, error] = [param(params, 'ok'), param(params, 'error')];
  return (
    <>
      {Object.hasOwn(d.flash, ok) && <OkText>{d.flash[ok as keyof Dict['flash']]}</OkText>}
      {error && <ErrorText>{d.errors[isErrorCode(error) ? error : 'unknown']}</ErrorText>}
    </>
  );
}
