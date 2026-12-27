import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db';
import { acceptInvitation, createInvitation, createSession, destroySession, getInvitation, getSessionContext, listTeam, login, removeMember, revokeInvitation, SESSION_TTL_MS, signup } from '@/lib/services/auth';
import { sha256Hex } from '@/lib/tokens';
import { context, DAY, expectCode, makeTenant, setPlan, testDb } from '../helpers';

let db: Db;
beforeEach(() => void (db = testDb()));
const who = { email: 'Me@Example.com', password: 'long enough', name: '나', workspaceName: '내 사업장' };

describe('가입과 로그인', () => {
  it('가입하면 로그인할 수 있고 비밀번호는 해시로 저장된다', async () => {
    const { userId } = await signup(db, who);
    expect((await login(db, 'me@example.com', 'long enough')).id).toBe(userId);
    expect((db.prepare('SELECT password_hash AS h FROM users').get() as { h: string }).h).toMatch(/^scrypt\$/);
  });
  it('워크스페이스 ID가 결제 주문번호에 들어갈 만큼 짧다', async () => expect((await signup(db, who)).workspaceId).toMatch(/^[a-z0-9]{10}$/));
  it('같은 이메일로 두 번 가입할 수 없다', async () => {
    await signup(db, who);
    await expectCode(() => signup(db, { ...who, email: 'me@example.com' }), 'email_taken');
  });
  it('동시에 가입해도 하나만 만들어지고 빈 사업장이 남지 않는다', async () => {
    const r = await Promise.allSettled([signup(db, who), signup(db, who)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM workspaces').get()).toEqual({ n: 1 });
  });
  it('짧은 비밀번호와 빈 이름을 거부한다', async () => {
    await expectCode(() => signup(db, { ...who, password: '1234567' }), 'password_too_short');
    await expectCode(() => signup(db, { ...who, workspaceName: ' ' }), 'name_required');
  });
  it('ALLOW_SIGNUP=false면 막고, 시드는 허용한다', async () => {
    const env = { ALLOW_SIGNUP: 'false' };
    await expectCode(() => signup(db, who, { env }), 'signup_disabled');
    await expect(signup(db, who, { env, force: true })).resolves.toBeTruthy();
  });
  it('없는 계정과 틀린 비밀번호를 구별해 주지 않는다', async () => {
    await signup(db, who);
    await expectCode(() => login(db, 'me@example.com', 'wrong password'), 'invalid_credentials');
    await expectCode(() => login(db, 'none@example.com', 'long enough'), 'invalid_credentials');
  });
});

describe('세션', () => {
  it('토큰의 SHA-256만 저장한다', async () => {
    const { userId } = await signup(db, who);
    const { token } = createSession(db, userId);
    expect(db.prepare('SELECT token_hash AS h FROM sessions').get()).toEqual({ h: sha256Hex(token) });
    expect(getSessionContext(db, token)?.user.id).toBe(userId);
  });
  it('만료되거나 로그아웃하면 끝난다', async () => {
    const { userId } = await signup(db, who);
    const { token } = createSession(db, userId);
    expect(getSessionContext(db, token, Date.now() + SESSION_TTL_MS + 1000)).toBeNull();
    destroySession(db, token);
    expect(getSessionContext(db, token)).toBeNull();
    expect(getSessionContext(db, undefined)).toBeNull();
  });
});

describe('팀 초대', () => {
  const join = { name: '팀원', password: 'long enough' };
  it('초대받은 이메일로만 같은 사업장에 들어온다', async () => {
    const owner = await makeTenant(db, { tier: 'business' });
    const token = createInvitation(db, owner, 'mate@example.com');
    const mate = context(db, await acceptInvitation(db, token, join));
    expect(mate.user).toMatchObject({ email: 'mate@example.com', role: 'member', workspace_id: owner.workspace.id });
  });
  it('한 번만 쓸 수 있고 7일 뒤 만료된다', async () => {
    const owner = await makeTenant(db, { tier: 'business' });
    const token = createInvitation(db, owner, 'mate@example.com');
    expect(getInvitation(db, token, Date.now() + 8 * DAY)).toBeNull();
    await acceptInvitation(db, token, join);
    await expectCode(() => acceptInvitation(db, token, join), 'invite_invalid');
  });
  it('비밀번호를 처리하는 사이 이용권이 끝나면 가입되지 않는다', async () => {
    const owner = await makeTenant(db, { tier: 'business' });
    const token = createInvitation(db, owner, 'mate@example.com');
    const joining = acceptInvitation(db, token, join);
    setPlan(db, owner.workspace.id, 'business', Date.now() - 1);
    await expectCode(() => joining, 'invite_invalid');
    expect(listTeam(db, owner.workspace.id).members).toHaveLength(1);
  });
  it('다시 초대하면 예전 링크는 닫힌다', async () => {
    const owner = await makeTenant(db, { tier: 'business' });
    const first = createInvitation(db, owner, 'mate@example.com');
    const second = createInvitation(db, owner, 'mate@example.com');
    expect(getInvitation(db, first)).toBeNull();
    expect(getInvitation(db, second)).not.toBeNull();
  });
  it('Business가 아니거나 대표가 아니면 초대할 수 없다', async () => {
    const pro = await makeTenant(db, { tier: 'pro' });
    await expectCode(() => createInvitation(db, pro, 'a@example.com'), 'plan_required');
    const biz = await makeTenant(db, { tier: 'business' });
    const mate = context(db, await acceptInvitation(db, createInvitation(db, biz, 'b@example.com'), join));
    await expectCode(() => createInvitation(db, mate, 'c@example.com'), 'owner_only');
  });
  it('이용권이 끝나면 팀원은 막히고 대표는 들어온다', async () => {
    const owner = await makeTenant(db, { tier: 'business' });
    const id = await acceptInvitation(db, createInvitation(db, owner, 'mate@example.com'), join);
    const [mate, boss] = [createSession(db, id).token, createSession(db, owner.user.id).token];
    expect(getSessionContext(db, mate)).not.toBeNull();
    setPlan(db, owner.workspace.id, 'business', Date.now() - 1);
    expect(getSessionContext(db, mate)).toBeNull();
    expect(getSessionContext(db, boss)).not.toBeNull();
    await expectCode(() => login(db, 'mate@example.com', join.password), 'team_suspended');
  });
  it('제외하면 세션도 끝나고, 다른 사업장은 건드릴 수 없다', async () => {
    const owner = await makeTenant(db, { tier: 'business' });
    const other = await makeTenant(db, { tier: 'business' });
    const id = await acceptInvitation(db, createInvitation(db, owner, 'mate@example.com'), join);
    const { token } = createSession(db, id);
    await expectCode(() => removeMember(db, other, id), 'not_found');
    await expectCode(() => removeMember(db, owner, owner.user.id), 'not_found');
    removeMember(db, owner, id);
    expect(getSessionContext(db, token)).toBeNull();
    createInvitation(db, owner, 'x@example.com');
    const inv = listTeam(db, owner.workspace.id).invitations[0]!;
    await expectCode(() => revokeInvitation(db, other, inv.id), 'not_found');
    revokeInvitation(db, owner, inv.id);
    expect(listTeam(db, owner.workspace.id).invitations).toHaveLength(0);
  });
});
