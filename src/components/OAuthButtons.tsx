import { enabledProviders, type OAuthProvider } from '@/lib/oauth/providers';
import type { Dict } from '@/lib/i18n';

const MARK: Record<OAuthProvider, React.ReactNode> = {
  google: (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  ),
  kakao: (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
      <path fill="#000" d="M9 1C4.58 1 1 3.79 1 7.22c0 2.2 1.47 4.14 3.7 5.24l-.94 3.45c-.08.3.27.55.54.37l4.13-2.73c.19.01.38.02.57.02 4.42 0 8-2.79 8-6.35S13.42 1 9 1z" />
    </svg>
  ),
};

/** One-click login. Plain links, not <Link>: prefetching would start a login. Renders nothing when no provider is set up. */
export function OAuthButtons({ d, next, invite }: { d: Dict; next?: string; invite?: string }) {
  const providers = enabledProviders();
  if (providers.length === 0) return null;
  const query = new URLSearchParams({ ...(next && { next }), ...(invite && { invite }) }).toString();
  return (
    <div className="oauth" data-testid="oauth">
      {providers.map((p) => (
        <a key={p} className={`btn btn-wide btn-${p}`} href={`/api/auth/oauth/${p}${query && `?${query}`}`} rel="nofollow">
          {MARK[p]}
          {d.auth.oauth[p]}
        </a>
      ))}
      <p className="hint">{d.auth.oauthAgree}</p>
      <p className="divider">{d.auth.orEmail}</p>
    </div>
  );
}
