import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as start } from '@/app/api/auth/oauth/[provider]/route';
import { GET as callback } from '@/app/api/auth/oauth/[provider]/callback/route';
import { OAUTH_ONLY } from '@/lib/auth/password';
import { migrate, setDbForTests, type Db } from '@/lib/db';
import { MIGRATIONS } from '@/lib/db/schema';
import { oauthMockUrl } from '@/lib/env';
import { enabledProviders, oauthConfig, parseProfile, type OAuthProfile } from '@/lib/oauth/providers';
import { beginOAuth, OAUTH_TTL_MS, openLink, sealLink, verifyOAuth } from '@/lib/oauth/state';
import { acceptInvitation, createInvitation, getInvitation, getSessionContext, listTeam, login } from '@/lib/services/auth';
import { linkWithPassword, signInWithOAuth } from '@/lib/services/oauth';
import { getSecret } from '@/lib/tokens';
import { createHash } from 'node:crypto';
import { context, DAY, expectCode, makeTenant, setPlan, testDb } from '../helpers';

const KEYS = { GOOGLE_CLIENT_ID: 'google-id', GOOGLE_CLIENT_SECRET: 'google-pass', KAKAO_CLIENT_ID: 'kakao-id', KAKAO_CLIENT_SECRET: '' };
const GOOGLE = { sub: 'g-1', email: 'New.User@Example.com', email_verified: true, name: '김새로' };
const KAKAO = { id: 4242, kakao_account: { email: 'kakao@example.com', is_email_valid: true, is_email_verified: true, profile: { nickname: '라이언' } } };
const person = (o: Partial<OAuthProfile> = {}): OAuthProfile => ({ provider: 'google', id: 'g-1', email: 'new.user@example.com', name: '김새로', ...o });

let db: Db;
beforeEach(() => {
  setDbForTests((db = testDb()));
  Object.assign(process.env, KEYS);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  setDbForTests(undefined);
  for (const k of Object.keys(KEYS)) delete process.env[k];
  process.env.ALLOW_SIGNUP = 'true';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const ctx = (provider: string) => ({ params: Promise.resolve({ provider }) });
const begin = (provider: string, query = '', ip = '198.51.100.1') => start(new Request(`http://x/api/auth/oauth/${provider}${query}`, { headers: { 'cf-connecting-ip': ip } }), ctx(provider));
const cookieOf = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

/** Replaces the network: a token answer, then a profile answer. */
function answer(profile: unknown, token: unknown = { access_token: 'at' }) {
  const http = vi.fn(async (url: string | URL | Request, init?: RequestInit) => (void init, Response.json(String(url).includes('token') ? token : profile)));
  vi.stubGlobal('fetch', http);
  return http;
}

/** Start, then callback as the browser would do it. */
async function run(provider: string, o: { query?: string; back?: (state: string) => string; cookie?: string; at?: string } = {}) {
  const res = await begin(provider, o.query);
  const state = new URL(res.headers.get('location')!).searchParams.get('state')!;
  const cookie = o.cookie ?? cookieOf(res, 'sm_oauth')!.split(';')[0]!;
  const to = o.at ?? provider;
  return callback(new Request(`http://x/cb?${o.back?.(state) ?? `code=abc&state=${state}`}`, { headers: { cookie: `sm_lang=ko; ${cookie}`, 'cf-connecting-ip': '198.51.100.1' } }), ctx(to));
}
const sessionUser = (res: Response) => getSessionContext(db, cookieOf(res, 'sm_session')?.split(';')[0]!.slice('sm_session='.length));

describe('마이그레이션 2', () => {
  it('기존 자료를 두고 oauth_accounts를 추가한다', () => {
    const old = new Database(':memory:');
    old.pragma('foreign_keys = ON');
    old.exec(MIGRATIONS[0] as string);
    old.pragma('user_version = 1');
    old.exec(`INSERT INTO workspaces (id, name, created_at) VALUES ('w', '상호', 1); INSERT INTO users VALUES ('u', 'w', 'a@example.com', '이름', 'hash', 'owner', 1);`);
    migrate(old);
    expect(old.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    const add = old.prepare(`INSERT INTO oauth_accounts (provider, provider_user_id, user_id, created_at) VALUES (?, ?, 'u', 1)`);
    add.run('google', '1');
    add.run('kakao', '1');
    expect(() => add.run('google', '1')).toThrow(/UNIQUE/);
    expect(() => add.run('naver', '1')).toThrow(/CHECK/);
    expect(old.prepare(`SELECT name FROM sqlite_master WHERE name = 'oauth_accounts_user'`).get()).toBeTruthy();
    old.exec(`DELETE FROM users WHERE id = 'u'`);
    expect(old.prepare('SELECT COUNT(*) AS n FROM oauth_accounts').get()).toEqual({ n: 0 });
  });
});

describe('프로바이더 설정', () => {
  it('필요한 값이 있을 때만 켜진다', () => {
    expect(enabledProviders({})).toEqual([]);
    expect(enabledProviders({ GOOGLE_CLIENT_ID: 'a' })).toEqual([]);
    expect(enabledProviders({ GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b' })).toEqual(['google']);
    expect(enabledProviders({ KAKAO_CLIENT_ID: 'a' })).toEqual(['kakao']);
    expect(enabledProviders({ KAKAO_CLIENT_ID: 'replace-with-key' })).toEqual([]);
  });
  it('꺼져 있거나 모르는 프로바이더는 시작도 콜백도 404다', async () => {
    delete process.env.KAKAO_CLIENT_ID;
    for (const p of ['kakao', 'naver', '__proto__']) {
      expect((await begin(p)).status).toBe(404);
      expect((await callback(new Request('http://x/cb?code=a&state=b'), ctx(p))).status).toBe(404);
    }
  });
  it('모의 서버는 앱과 모의 서버가 모두 로컬일 때만 쓴다', () => {
    const local = 'http://127.0.0.1:3914';
    expect(oauthMockUrl({ APP_URL: 'http://localhost:3913', OAUTH_MOCK_URL: local })).toBe(local);
    expect(oauthMockUrl({ APP_URL: 'https://sugeummate.test', OAUTH_MOCK_URL: local })).toBeNull();
    expect(oauthMockUrl({ APP_URL: 'http://localhost:3913', OAUTH_MOCK_URL: 'https://evil.test' })).toBeNull();
    expect(oauthMockUrl({ OAUTH_MOCK_URL: local })).toBeNull();
    expect(oauthMockUrl({ APP_URL: 'ftp://x', OAUTH_MOCK_URL: local })).toBeNull();
    expect(oauthConfig('google', { ...KEYS, APP_URL: 'https://sugeummate.test', OAUTH_MOCK_URL: local })!.tokenUrl).toBe('https://oauth2.googleapis.com/token');
  });
});

describe('시작', () => {
  it.each([
    ['google', 'https://accounts.google.com/o/oauth2/v2/auth', 'openid email profile'],
    ['kakao', 'https://kauth.kakao.com/oauth/authorize', 'profile_nickname,account_email'],
  ])('%s로 state와 PKCE를 붙여 보낸다', async (provider, url, scope) => {
    const res = await begin(provider);
    const to = new URL(res.headers.get('location')!);
    expect(res.status).toBe(302);
    expect(to.origin + to.pathname).toBe(url);
    const q = Object.fromEntries(to.searchParams);
    expect(q).toMatchObject({ response_type: 'code', client_id: `${provider}-id`, scope, code_challenge_method: 'S256', redirect_uri: `https://sugeummate.test/api/auth/oauth/${provider}/callback` });
    expect(Buffer.from(q.state!, 'base64url')).toHaveLength(32);
    const cookie = cookieOf(res, 'sm_oauth')!;
    for (const part of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Max-Age=600']) expect(cookie).toContain(part);
    const { verifier } = JSON.parse(Buffer.from(cookie.slice('sm_oauth='.length).split('.')[0]!, 'base64url').toString()) as { verifier: string };
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(q.code_challenge);
  });
  it('한 주소에서 너무 많이 시도하면 막는다', async () => {
    let last = '';
    for (let i = 0; i < 41; i++) last = (await begin('google', '', '198.51.100.77')).headers.get('location')!;
    expect(last).toBe('/login?error=rate_limited');
    expect((await begin('google', '', '198.51.100.78')).headers.get('location')).toContain('accounts.google.com');
  });
});

describe('state 검증', () => {
  const secret = 's'.repeat(32);
  const made = beginOAuth(secret, 'google', { next: null, invite: null }, 1000);
  const check = (o: { secret?: string; cookie?: string; provider?: 'google' | 'kakao'; state?: string | null; now?: number } = {}) =>
    verifyOAuth(o.secret ?? secret, 'cookie' in o ? o.cookie : made.cookie, o.provider ?? 'google', o.state === undefined ? made.attempt.state : o.state, o.now ?? 2000);
  it('같은 브라우저의 같은 시도만 통과한다', () => {
    expect(check()).toMatchObject({ provider: 'google', next: '/dashboard' });
    expect(check({ state: 'other' })).toBeNull();
    expect(check({ state: null })).toBeNull();
    expect(check({ cookie: undefined })).toBeNull();
    expect(check({ provider: 'kakao' })).toBeNull();
    expect(check({ secret: 'x'.repeat(32) })).toBeNull();
    expect(check({ cookie: `${Buffer.from('{}').toString('base64url')}.${made.cookie.split('.')[1]}` })).toBeNull();
  });
  it('10분이 지나면 만료된다', () => {
    expect(check({ now: 1000 + OAUTH_TTL_MS - 1 })).not.toBeNull();
    expect(check({ now: 1000 + OAUTH_TTL_MS })).toBeNull();
  });
  it.each([['state가 다르면', () => 'code=abc&state=wrong'], ['취소하면', (s: string) => `error=access_denied&state=${s}`], ['코드가 없으면', (s: string) => `state=${s}`]])('%s 로그인되지 않고 쿠키는 지워진다', async (_, back) => {
    const http = answer(GOOGLE);
    const res = await run('google', { back });
    expect(res.headers.get('location')).toBe('/login?error=oauth_failed');
    expect(cookieOf(res, 'sm_oauth')).toContain('Max-Age=0');
    expect(cookieOf(res, 'sm_session')).toBeUndefined();
    expect(http).not.toHaveBeenCalled();
  });
  it('다른 프로바이더의 콜백으로는 쓸 수 없다', async () => {
    answer(KAKAO);
    expect((await run('google', { at: 'kakao' })).headers.get('location')).toBe('/login?error=oauth_failed');
  });
});

describe('이동할 주소', () => {
  it.each(['//evil.test', 'https://evil.test', '/\\evil.test', '/.//evil.test', '/x/..//evil.test', 'javascript:alert(1)'])('%s로는 보내지 않는다', async (next) => {
    answer(GOOGLE);
    expect((await run('google', { query: `?next=${encodeURIComponent(next)}` })).headers.get('location')).toBe('/dashboard');
  });
  it('우리 사이트의 주소로는 보낸다', async () => {
    answer(GOOGLE);
    expect((await run('google', { query: `?next=${encodeURIComponent('/dashboard/billing?a=1')}` })).headers.get('location')).toBe('/dashboard/billing?a=1');
  });
});

describe('프로필', () => {
  it('Google은 인증된 이메일만 받는다', async () => {
    for (const email_verified of [false, undefined, 'true']) await expectCode(() => parseProfile('google', { ...GOOGLE, email_verified }), 'oauth_unverified');
    expect(parseProfile('google', GOOGLE)).toEqual(person());
  });
  it('카카오는 인증되고 유효한 이메일이 있어야 한다', async () => {
    for (const o of [{ email: undefined }, { is_email_verified: false }, { is_email_verified: undefined }, { is_email_valid: false }]) {
      await expectCode(() => parseProfile('kakao', { ...KAKAO, kakao_account: { ...KAKAO.kakao_account, ...o } }), 'oauth_email_required');
    }
    await expectCode(() => parseProfile('kakao', { id: 1 }), 'oauth_email_required');
    expect(parseProfile('kakao', KAKAO)).toMatchObject({ id: '4242', email: 'kakao@example.com', name: '라이언' });
  });
  it('회원 번호가 없으면 거절한다', () => expectCode(() => parseProfile('google', { ...GOOGLE, sub: undefined }), 'oauth_failed'));
  it('미인증 이메일이면 계정을 만들지 않고 돌려보낸다', async () => {
    answer({ ...GOOGLE, email_verified: false });
    expect((await run('google')).headers.get('location')).toBe('/login?error=oauth_unverified');
    answer({ id: 1, kakao_account: {} });
    expect((await run('kakao')).headers.get('location')).toBe('/login?error=oauth_email_required');
    expect(count('users')).toBe(0);
  });
  it('토큰을 받지 못하거나 응답이 없으면 실패로 끝난다', async () => {
    answer(GOOGLE, { error: 'invalid_grant' });
    expect((await run('google')).headers.get('location')).toBe('/login?error=oauth_failed');
    vi.stubGlobal('fetch', async () => { throw new Error('down'); });
    expect((await run('google')).headers.get('location')).toBe('/login?error=oauth_failed');
  });
});

describe('로그인과 가입', () => {
  it('처음이면 사업장을 만들고 세션을 준다', async () => {
    const http = answer(GOOGLE);
    const res = await run('google');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/dashboard');
    expect(cookieOf(res, 'sm_session')).toContain(`Max-Age=${30 * 86_400}`);
    expect(cookieOf(res, 'sm_session')).toMatch(/HttpOnly; SameSite=Lax; Secure/);
    expect(sessionUser(res)).toMatchObject({ user: { email: 'new.user@example.com', name: '김새로', role: 'owner', password_hash: OAUTH_ONLY }, workspace: { name: '김새로의 사업장', plan: 'free' } });
    const sent = new URLSearchParams(String(http.mock.calls[0]![1]!.body));
    expect(Object.fromEntries(sent)).toMatchObject({ grant_type: 'authorization_code', code: 'abc', client_secret: 'google-pass', redirect_uri: 'https://sugeummate.test/api/auth/oauth/google/callback' });
    expect(sent.get('code_verifier')).toHaveLength(43);
  });
  it('카카오 Client Secret은 값이 있을 때만 보낸다', async () => {
    const http = answer(KAKAO);
    const secretOf = (n: number) => new URLSearchParams(String(http.mock.calls[n]![1]!.body)).get('client_secret');
    await run('kakao');
    process.env.KAKAO_CLIENT_SECRET = 'kakao-pass';
    await run('kakao');
    expect([secretOf(0), secretOf(2)]).toEqual([null, 'kakao-pass']);
    expect(count('users')).toBe(1);
  });
  it('이름이 없으면 "내 사업장"이다', () => {
    const { userId } = signInWithOAuth(db, person({ name: '' }));
    expect(context(db, userId)).toMatchObject({ user: { name: 'new.user' }, workspace: { name: '내 사업장' } });
  });
  it('다시 로그인하면 같은 계정이고, 이메일이 바뀌어도 회원 번호로 찾는다', () => {
    const first = signInWithOAuth(db, person());
    expect(signInWithOAuth(db, person({ email: 'changed@example.com' }))).toEqual({ userId: first.userId, notice: '' });
    expect(count('users')).toBe(1);
  });
  it('같은 이메일의 비밀번호 계정이 있으면 세션 없이 확인 화면으로 보낸다', async () => {
    const a = await makeTenant(db);
    answer({ ...GOOGLE, email: ` ${a.user.email.toUpperCase()} ` });
    const res = await run('google', { query: '?next=/dashboard/billing' });
    expect(res.headers.get('location')).toBe('/login/link');
    expect(cookieOf(res, 'sm_session')).toBeUndefined();
    expect([count('sessions'), count('oauth_accounts')]).toEqual([0, 0]);
    const cookie = cookieOf(res, 'sm_oauth_link')!;
    for (const part of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Max-Age=600', 'Path=/login/link']) expect(cookie).toContain(part);
    expect(openLink(getSecret(db), cookie.split(';')[0]!.slice('sm_oauth_link='.length))).toMatchObject({ profile: { id: 'g-1', email: a.user.email }, next: '/dashboard/billing' });
  });
  it('비밀번호가 맞아야 연결되고, 그 뒤로는 바로 로그인된다', async () => {
    const a = await makeTenant(db);
    const me = person({ email: a.user.email });
    await expectCode(() => linkWithPassword(db, me, 'wrong password'), 'invalid_credentials');
    await expectCode(() => signInWithOAuth(db, me, { confirmedUserId: 'someone-else' }), 'oauth_password_needed');
    expect(count('oauth_accounts')).toBe(0);
    expect(await linkWithPassword(db, me, 'correct horse')).toEqual({ userId: a.user.id, notice: 'oauthLinked' });
    expect(await linkWithPassword(db, me, 'correct horse')).toEqual({ userId: a.user.id, notice: '' });
    answer({ ...GOOGLE, email: a.user.email });
    expect(sessionUser(await run('google'))!.user.id).toBe(a.user.id);
    expect([count('workspaces'), count('oauth_accounts')]).toEqual([1, 1]);
    expect((await login(db, a.user.email, 'correct horse')).id).toBe(a.user.id);
  });
  it('한 번 확인했거나 비밀번호가 없는 계정은 두 번째 서비스를 바로 연결한다', async () => {
    const a = await makeTenant(db);
    await linkWithPassword(db, person({ email: a.user.email }), 'correct horse');
    expect(signInWithOAuth(db, person({ provider: 'kakao', id: '7', email: a.user.email }))).toEqual({ userId: a.user.id, notice: 'oauthLinked' });
    const { userId } = signInWithOAuth(db, person({ id: 'g-2' }));
    expect(signInWithOAuth(db, person({ provider: 'kakao', id: '8' }))).toEqual({ userId, notice: 'oauthLinked' });
  });
  it('확인 대기 쿠키는 위조, 만료, 다른 용도의 쿠키를 받지 않는다', () => {
    const secret = getSecret(db);
    const sealed = sealLink(secret, { profile: person(), next: '/dashboard', invite: '' }, 1000);
    expect(openLink(secret, sealed, 2000)).toMatchObject({ profile: person() });
    expect(openLink(secret, sealed, 1000 + OAUTH_TTL_MS)).toBeNull();
    expect(openLink('x'.repeat(32), sealed, 2000)).toBeNull();
    expect(openLink(secret, undefined, 2000)).toBeNull();
    expect(openLink(secret, beginOAuth(secret, 'google', { next: null, invite: null }, 1000).cookie, 2000)).toBeNull();
    expect(verifyOAuth(secret, sealed, 'google', 'x', 2000)).toBeNull();
  });
  it('이용권이 끝난 팀원에게는 비밀번호를 묻지 않고 막는다', async () => {
    const boss = await makeTenant(db, { tier: 'business' });
    const mate = await acceptInvitation(db, createInvitation(db, boss, 'new.user@example.com'), { name: '팀원', password: 'long enough' });
    await expectCode(() => signInWithOAuth(db, person()), 'oauth_password_needed');
    setPlan(db, boss.workspace.id, 'business', Date.now() - 1);
    await expectCode(() => signInWithOAuth(db, person()), 'team_suspended');
    await expectCode(() => linkWithPassword(db, person(), 'long enough'), 'team_suspended');
    expect(context(db, mate).user.role).toBe('member');
  });
  it('간편 로그인 전용 계정은 어떤 비밀번호로도 들어갈 수 없다', async () => {
    signInWithOAuth(db, person());
    for (const pw of [OAUTH_ONLY, '', 'anything']) await expectCode(() => login(db, 'new.user@example.com', pw), 'invalid_credentials');
  });
  it('가입을 막아도 기존 회원은 로그인된다', async () => {
    const { userId } = signInWithOAuth(db, person());
    process.env.ALLOW_SIGNUP = 'false';
    expect(signInWithOAuth(db, person()).userId).toBe(userId);
    answer(KAKAO);
    expect((await run('kakao')).headers.get('location')).toBe('/login?error=signup_disabled');
    expect([count('users'), count('oauth_accounts')]).toEqual([1, 1]);
  });
});

describe('팀 초대', () => {
  const invited = 'new.user@example.com';
  it('초대받은 이메일이면 팀원으로 가입하고 초대는 사라진다', async () => {
    const boss = await makeTenant(db, { tier: 'business' });
    const token = createInvitation(db, boss, invited);
    process.env.ALLOW_SIGNUP = 'false';
    answer(GOOGLE);
    const res = await run('google', { query: `?invite=${token}` });
    expect(res.headers.get('location')).toBe('/dashboard');
    expect(sessionUser(res)).toMatchObject({ user: { role: 'member' }, workspace: { id: boss.workspace.id } });
    expect(getInvitation(db, token)).toBeNull();
    expect(count('workspaces')).toBe(1);
  });
  it('이메일이 다르거나 만료된 초대면 가입하지 않고 초대 화면으로 돌아간다', async () => {
    const boss = await makeTenant(db, { tier: 'business' });
    const token = createInvitation(db, boss, 'someone@example.com');
    answer(GOOGLE);
    expect((await run('google', { query: `?invite=${token}` })).headers.get('location')).toBe(`/invite/${token}?error=invite_email_mismatch`);
    const mine = createInvitation(db, boss, invited);
    await expectCode(() => signInWithOAuth(db, person(), { invite: mine, now: Date.now() + 8 * DAY }), 'invite_invalid');
    setPlan(db, boss.workspace.id, 'business', Date.now() - 1);
    await expectCode(() => signInWithOAuth(db, person(), { invite: mine }), 'invite_invalid');
    expect([count('users'), count('oauth_accounts')]).toEqual([1, 0]);
  });
  it('취소해도 초대와 이동할 주소를 잃지 않는다', async () => {
    const res = await run('google', { query: '?invite=tok_1&next=/dashboard/team', back: (s) => `error=access_denied&state=${s}` });
    expect(res.headers.get('location')).toBe('/login?error=oauth_failed&next=%2Fdashboard%2Fteam&invite=tok_1');
  });
  it('이미 다른 사업장이 있으면 그 계정으로 로그인하고 초대는 남긴다', async () => {
    const boss = await makeTenant(db, { tier: 'business' });
    const token = createInvitation(db, boss, invited);
    const { userId } = signInWithOAuth(db, person());
    expect(signInWithOAuth(db, person(), { invite: token })).toEqual({ userId, notice: 'inviteSkipped' });
    expect(signInWithOAuth(db, person({ provider: 'kakao', id: '9' }), { invite: token })).toEqual({ userId, notice: 'inviteSkipped' });
    expect(listTeam(db, boss.workspace.id).members).toHaveLength(1);
    expect(getInvitation(db, token)).not.toBeNull();
  });
  it('Business가 끝나면 팀원은 간편 로그인으로도 들어올 수 없다', async () => {
    const boss = await makeTenant(db, { tier: 'business' });
    signInWithOAuth(db, person(), { invite: createInvitation(db, boss, invited) });
    setPlan(db, boss.workspace.id, 'business', Date.now() - 1);
    answer(GOOGLE);
    expect((await run('google')).headers.get('location')).toBe('/login?error=team_suspended');
    await expectCode(() => signInWithOAuth(db, person({ provider: 'kakao', id: '9' })), 'team_suspended');
    expect(count('oauth_accounts')).toBe(1);
  });
});
