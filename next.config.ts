import type { NextConfig } from 'next';

/** Host of APP_URL, so Server Actions accept the public origin behind Cloudflare Tunnel. */
function appHosts(): string[] {
  try {
    return process.env.APP_URL ? [new URL(process.env.APP_URL).host] : [];
  } catch {
    return [];
  }
}

const csp = (formAction: string) => ({ key: 'Content-Security-Policy', value: `frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action ${formAction}` });
const privateHeaders = [
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'Cache-Control', value: 'no-store' },
];
// Client links are bearer capabilities: never send them to other sites as a Referer.
const linkHeaders = [...privateHeaders, { key: 'Referrer-Policy', value: 'same-origin' }];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['better-sqlite3'],
  experimental: { serverActions: { bodySizeLimit: '6mb', allowedOrigins: appHosts() } },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          csp("'self'"),
        ],
      },
      { source: '/p/:path*', headers: linkHeaders },
      { source: '/api/p/:path*', headers: linkHeaders },
      { source: '/invite/:path*', headers: linkHeaders },
      { source: '/dashboard/:path*', headers: privateHeaders },
      // The payment SDK submits a form from this page to the PG and card companies.
      { source: '/dashboard/billing', headers: [csp("'self' https:")] },
    ];
  },
};

export default nextConfig;
