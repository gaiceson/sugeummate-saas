const DEV_URL = 'http://localhost:3903';

export type Env = Record<string, string | undefined>;

/** Reduces any URL-ish value to a bare origin, so a sloppy APP_URL cannot produce broken links. */
export function normalizeOrigin(raw: string | undefined | null): string | null {
  let v = (raw ?? '').trim();
  if (!v) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `https://${v}`;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** A value still carrying the public `.env.example` placeholder is treated as not set. */
export function isPlaceholder(value: string | undefined | null): boolean {
  return /^\s*replace-with-/i.test(value ?? '');
}

/** Reads by computed name on purpose: Next.js would otherwise inline NEXT_PUBLIC_* at build time. */
export function secretEnv(name: string, env: Env = process.env): string {
  const value = env[name]?.trim() ?? '';
  return isPlaceholder(value) ? '' : value;
}

export function getAppUrl(env: Env = process.env): string {
  return normalizeOrigin(env.APP_URL) ?? DEV_URL;
}

export function allowSignup(env: Env = process.env): boolean {
  return !['false', '0', 'no', 'off'].includes((env.ALLOW_SIGNUP ?? 'true').trim().toLowerCase());
}

function isLocalOrigin(env: Env): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(getAppUrl(env)).hostname);
}

export type BillingMode = 'portone_v2' | 'mock' | 'off';

export const PORTONE_VARS = ['NEXT_PUBLIC_PORTONE_STORE_ID', 'NEXT_PUBLIC_PORTONE_CHANNEL_KEY', 'PORTONE_API_SECRET', 'PORTONE_WEBHOOK_SECRET'] as const;

/**
 * How payments run. Mock mode hands out passes for free, so it only ever works on a local address:
 * leaving BILLING_MODE=mock on the public server switches billing off instead.
 */
export function billingMode(env: Env = process.env): BillingMode {
  if ((env.BILLING_PROVIDER ?? '').trim().toLowerCase() !== 'portone_v2') return 'off';
  const mode = (env.BILLING_MODE ?? '').trim().toLowerCase() || 'portone_v2';
  if (mode === 'mock') return isLocalOrigin(env) ? 'mock' : 'off';
  if (mode !== 'portone_v2') return 'off';
  return PORTONE_VARS.every((name) => secretEnv(name, env)) ? 'portone_v2' : 'off';
}

export function allowTestChannel(env: Env = process.env): boolean {
  return (env.PORTONE_ALLOW_TEST_CHANNEL ?? '').trim().toLowerCase() === 'true';
}

const EASY_PAY = ['KAKAOPAY', 'NAVERPAY', 'TOSSPAY', 'PAYCO', 'SAMSUNGPAY'] as const;
export type EasyPay = (typeof EASY_PAY)[number];

/** Easy-pay buttons to offer; must match the wallets contracted with KICC. */
export function easyPayProviders(env: Env = process.env): EasyPay[] {
  const raw = secretEnv('NEXT_PUBLIC_PORTONE_EASY_PAY', env) || 'KAKAOPAY,NAVERPAY';
  const wanted = raw.toUpperCase().split(',').map((s) => s.trim());
  return EASY_PAY.filter((p) => wanted.includes(p));
}

/**
 * Base URL of a stand-in for Google and Kakao, for tests without a network. It decides who somebody is, so it
 * only works when both it and the site itself are on this machine.
 */
export function oauthMockUrl(env: Env = process.env): string | null {
  const origin = normalizeOrigin(env.OAUTH_MOCK_URL);
  // getAppUrl() falls back to localhost, so a missing APP_URL must not count as local here.
  return origin && normalizeOrigin(env.APP_URL) && isLocalOrigin(env) && isLocalOrigin({ APP_URL: origin }) ? origin : null;
}

/** Human-readable warnings for missing/unsafe configuration. Never throws, never prints a secret. */
export function validateEnv(env: Env = process.env): string[] {
  const w: string[] = [];
  const prod = env.NODE_ENV === 'production';
  const origin = normalizeOrigin(env.APP_URL);
  if (!origin) w.push(`APP_URL이 없거나 잘못되었습니다. ${DEV_URL}을 사용하므로 거래처 링크가 열리지 않을 수 있습니다.`);
  else if (prod && !origin.startsWith('https://') && !isLocalOrigin(env)) w.push('APP_URL이 https가 아니어서 세션 쿠키에 Secure가 붙지 않습니다.');
  if (secretEnv('APP_SECRET', env).length < 32) w.push('APP_SECRET이 32자 미만이거나 비어 있어 DB에 자동 생성된 키를 사용합니다.');
  if (!env.DATABASE_URL) w.push('DATABASE_URL이 없어 file:./data/sugeummate.db를 사용합니다.');
  if (!env.UPLOAD_DIR) w.push('UPLOAD_DIR이 없어 ./data/uploads를 사용합니다.');
  if (!secretEnv('CRON_SECRET', env)) w.push('CRON_SECRET이 없어 /api/cron/overdue-check가 모든 요청을 거부합니다.');
  if (Boolean(secretEnv('GOOGLE_CLIENT_ID', env)) !== Boolean(secretEnv('GOOGLE_CLIENT_SECRET', env))) w.push('GOOGLE_CLIENT_ID와 GOOGLE_CLIENT_SECRET 중 하나만 있어 구글 로그인이 꺼져 있습니다.');
  if (env.OAUTH_MOCK_URL) w.push(oauthMockUrl(env) ? 'OAUTH_MOCK_URL: 간편 로그인이 모의 서버를 사용합니다.' : 'OAUTH_MOCK_URL은 로컬 주소에서만 동작하므로 무시합니다.');
  if ((env.BILLING_PROVIDER ?? '').trim().toLowerCase() !== 'portone_v2') w.push('BILLING_PROVIDER가 portone_v2가 아니어서 결제가 꺼져 있습니다.');
  else if ((env.BILLING_MODE ?? '').trim().toLowerCase() === 'mock') {
    w.push(billingMode(env) === 'mock' ? 'BILLING_MODE=mock: 실제 결제 없이 이용권이 발급됩니다.' : 'BILLING_MODE=mock은 로컬 주소에서만 동작합니다. 결제가 꺼져 있습니다.');
  } else {
    for (const name of PORTONE_VARS) if (!secretEnv(name, env)) w.push(`${name}이(가) 설정되지 않아 결제가 꺼져 있습니다.`);
    if (prod && allowTestChannel(env)) w.push('PORTONE_ALLOW_TEST_CHANNEL=true: 테스트 결제로도 이용권이 발급됩니다. 운영에서는 끄세요.');
  }
  return w;
}
