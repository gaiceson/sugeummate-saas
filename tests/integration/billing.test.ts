import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/db';
import { findMismatch, portoneFetcher, signWebhook, verifyWebhook, type PortOnePayment } from '@/lib/billing/portone';
import { buildPaymentId, completePayment, handleWebhook, listPayments, preparePayment, reconcilePayments, settle } from '@/lib/billing/service';
import type { AuthContext } from '@/lib/types';
import type { Tier } from '@/lib/plans';
import { context, DAY, expectCode, makeTenant, NOW, payment, testDb } from '../helpers';

let db: Db;
let a: AuthContext;
beforeEach(async () => {
  db = testDb();
  a = await makeTenant(db);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
const ws = () => context(db, a.user.id).workspace;
const order = (tier: Tier = 'pro', now = NOW) => preparePayment(db, a, tier, { now });
const answer = (p: PortOnePayment | null) => async () => p;
const buy = async (tier: Tier = 'pro', now = NOW) => {
  const o = order(tier, now);
  await completePayment(db, a, o.paymentId, { fetchPayment: answer(payment(o.paymentId, o.totalAmount)), now });
  return o.paymentId;
};
const left = () => (ws().plan_expires_at! - NOW) / DAY;

describe('주문 준비', () => {
  it('주문번호는 정해진 형식이고 KICC 한도 40자를 넘지 않는다', () => {
    const o = order('business');
    expect(o.paymentId).toBe(`sugeum_${a.workspace.id}_business_${NOW}`);
    expect(o.paymentId).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
    expect(buildPaymentId('a'.repeat(10), 'business', 9_999_999_999_999)).toHaveLength(40);
  });
  it('금액은 서버가 정한다', () => {
    expect(order('pro')).toMatchObject({ mode: 'portone_v2', totalAmount: 29_000, storeId: 'store-test', channelKey: 'channel-key-test', redirectUrl: 'https://sugeummate.test/dashboard/billing' });
    expect(order('business').totalAmount).toBe(49_000);
  });
  it('같은 순간에 눌러도 주문번호가 겹치지 않는다', () => expect(order().paymentId).not.toBe(order().paymentId));
  it('상품명이 KICC 한도 50바이트를 넘지 않는다', () => expect(Buffer.byteLength(order('business').orderName)).toBeLessThanOrEqual(50));
  it('대표만 결제할 수 있고, 결제가 꺼져 있으면 막는다', async () => {
    await expectCode(() => preparePayment(db, { ...a, user: { ...a.user, role: 'member' } }, 'pro'), 'owner_only');
    await expectCode(() => preparePayment(db, a, 'pro', { env: {} }), 'billing_not_configured');
  });
  it('Business 이용 중에는 Pro를 살 수 없다', async () => {
    await buy('business');
    await expectCode(() => order('pro'), 'billing_downgrade');
  });
});

describe('결제 확인', () => {
  it('확인되면 30일 이용권이 적용된다', async () => {
    await buy();
    expect(ws()).toMatchObject({ plan: 'pro', plan_expires_at: NOW + 30 * DAY });
  });
  it('연장하면 남은 기간에 30일이 더해진다', async () => {
    await buy();
    await buy('pro', NOW + 10 * DAY);
    expect(left()).toBe(60);
  });
  it('같은 결제를 여러 번 확인해도 한 번만 적용된다', async () => {
    const o = order();
    const run = () => completePayment(db, a, o.paymentId, { fetchPayment: answer(payment(o.paymentId, 29_000)), now: NOW });
    await Promise.all([run(), run(), run()]);
    await run();
    expect(left()).toBe(30);
  });
  it.each([
    ['금액', { amount: { total: 100 } }],
    ['금액 누락', { amount: undefined }],
    ['통화', { currency: 'USD' }],
    ['상점', { storeId: 'store-other' }],
    ['채널', { channel: { type: 'LIVE', key: 'channel-key-other' } }],
    ['테스트 채널', { channel: { type: 'TEST', key: 'channel-key-test' } }],
    ['채널 누락', { channel: undefined }],
    ['주문번호', { id: 'sugeum_other' }],
  ] as [string, Partial<PortOnePayment>][])('위변조: %s이(가) 다르면 적용하지 않는다', async (_, o) => {
    const { paymentId } = order();
    await expectCode(() => completePayment(db, a, paymentId, { fetchPayment: answer(payment(paymentId, 29_000, o)), now: NOW }), 'billing_mismatch');
    expect(ws().plan).toBe('free');
    expect(listPayments(db, a.workspace.id)[0]!.status).toBe('mismatch');
  });
  it('결제 내역에는 실제로 결제된 건만 나오고, 시도가 많아도 밀려나지 않는다', async () => {
    const paid = await buy();
    for (let i = 1; i <= 31; i++) settle(db, order('pro', NOW + i).paymentId, { ...payment('x', 29_000), status: 'FAILED' });
    for (let i = 1; i <= 31; i++) order('pro', NOW + 100 + i);
    expect(listPayments(db, a.workspace.id).map((p) => p.payment_id)).toEqual([paid]);
    expect(db.prepare('SELECT status, COUNT(*) AS n FROM billing_payments GROUP BY status ORDER BY status').all()).toEqual([{ status: 'failed', n: 31 }, { status: 'paid', n: 1 }, { status: 'pending', n: 31 }]);
  });
  it('결제 내역의 사용 기간은 이어지고, 마지막 날은 만료일과 같다', async () => {
    await buy('pro', NOW);
    await buy('pro', NOW + 5 * DAY);
    const [second, first] = listPayments(db, a.workspace.id);
    expect(first!.period).toEqual({ start: NOW, end: NOW + 30 * DAY });
    expect(second!.period).toEqual({ start: NOW + 30 * DAY, end: ws().plan_expires_at });
  });
  it('전액 환불한 결제는 내역에 남고 사용 기간은 없다', async () => {
    const id = await buy();
    settle(db, id, { ...payment(id, 29_000), status: 'CANCELLED' }, { now: NOW + DAY });
    expect(listPayments(db, a.workspace.id)).toMatchObject([{ payment_id: id, status: 'refunded', period: null }]);
  });
  it('Pro 금액으로 Business를 살 수 없다', async () => {
    const { paymentId } = order('business');
    await expectCode(() => completePayment(db, a, paymentId, { fetchPayment: answer(payment(paymentId, 29_000)) }), 'billing_mismatch');
  });
  it.each(['READY', 'PAY_PENDING', 'VIRTUAL_ACCOUNT_ISSUED', 'FAILED', 'SOMETHING_NEW'])('%s 상태는 결제 완료가 아니다', async (status) => {
    const { paymentId } = order();
    await expectCode(() => completePayment(db, a, paymentId, { fetchPayment: answer(payment(paymentId, 29_000, { status })) }), 'billing_not_paid');
    expect(ws().plan).toBe('free');
  });
  it('실패한 뒤 같은 주문으로 다시 결제하면 적용된다', () => {
    const { paymentId } = order();
    expect(settle(db, paymentId, payment(paymentId, 29_000, { status: 'FAILED' }), { now: NOW })).toBe('failed');
    expect(settle(db, paymentId, payment(paymentId, 29_000), { now: NOW })).toBe('granted');
  });
  it('다른 사업장의 주문이나 없는 주문은 확인할 수 없다', async () => {
    const b = await makeTenant(db);
    const { paymentId } = order();
    const fetchPayment = vi.fn(answer(payment(paymentId, 29_000)));
    await expectCode(() => completePayment(db, b, paymentId, { fetchPayment }), 'not_found');
    await expectCode(() => completePayment(db, a, 'sugeum_none', { fetchPayment }), 'not_found');
    expect(fetchPayment).not.toHaveBeenCalled();
  });
  it('테스트 채널은 명시적으로 허용할 때만 통과한다', () => {
    const env = { NEXT_PUBLIC_PORTONE_STORE_ID: 'store-test', NEXT_PUBLIC_PORTONE_CHANNEL_KEY: 'channel-key-test' };
    const p = payment('x', 1, { channel: { type: 'TEST' } });
    expect(findMismatch(p, { paymentId: 'x', amount: 1 }, env)).toBe('channel type TEST');
    expect(findMismatch(p, { paymentId: 'x', amount: 1 }, { ...env, PORTONE_ALLOW_TEST_CHANNEL: 'true' })).toBeNull();
  });
  it('mock 모드는 로컬에서만 결제 없이 적용한다', async () => {
    const env = { BILLING_PROVIDER: 'portone_v2', BILLING_MODE: 'mock', APP_URL: 'http://localhost:3903' };
    const o = preparePayment(db, a, 'pro', { env, now: NOW });
    expect(o.mode).toBe('mock');
    await completePayment(db, a, o.paymentId, { env, now: NOW });
    expect(ws().plan).toBe('pro');
  });
});

describe('취소와 환불', () => {
  const cancel = (id: string, status = 'CANCELLED') => settle(db, id, payment(id, 29_000, { status }), { now: NOW + DAY });
  it('취소되면 이용권이 끝난다', async () => {
    const id = await buy();
    expect(cancel(id)).toBe('refunded');
    expect(ws()).toMatchObject({ plan: 'free', plan_expires_at: null });
  });
  it('부분 환불도 해지로 처리한다', async () => {
    expect(cancel(await buy(), 'PARTIAL_CANCELLED')).toBe('refunded');
    expect(ws().plan).toBe('free');
  });
  it('부분 환불은 따로 결제한 이용권의 기간을 줄이지 않고, 이어서 전액 취소되면 모두 회수한다', async () => {
    const first = await buy();
    await buy('pro', NOW + 5 * DAY);
    const end = (status: string) => settle(db, first, payment(first, 29_000, { status }), { now: NOW + 20 * DAY });
    expect(end('PARTIAL_CANCELLED')).toBe('refunded');
    expect(left()).toBe(50);
    expect(end('PARTIAL_CANCELLED')).toBe('canceled');
    expect(end('CANCELLED')).toBe('refunded');
    expect(left()).toBe(35);
  });
  it('연장분만 취소하면 원래 기간이 남는다', async () => {
    await buy();
    cancel(await buy('pro', NOW + 1));
    expect(left()).toBe(30);
  });
  it('업그레이드를 취소하면 Pro로 돌아간다', async () => {
    await buy('pro');
    const id = await buy('business', NOW + DAY);
    expect(ws().plan).toBe('business');
    cancel(id);
    expect(ws()).toMatchObject({ plan: 'pro', plan_expires_at: NOW + 30 * DAY });
  });
  it('취소 뒤 늦게 도착한 PAID 응답이 이용권을 되살리지 않는다', () => {
    const { paymentId } = order();
    cancel(paymentId);
    expect(settle(db, paymentId, payment(paymentId, 29_000), { now: NOW })).toBe('canceled');
    expect(ws().plan).toBe('free');
  });
});

describe('결제 대사', () => {
  const at = (now: number, reply: (id: string) => PortOnePayment | null, env?: Record<string, string>) => reconcilePayments(db, { now, fetchPayment: async (id) => reply(id), ...(env && { env }) });
  it('웹훅이 오지 않은 환불을 찾아 이용권을 끝낸다', async () => {
    await buy();
    expect(await at(NOW + DAY, (id) => payment(id, 29_000, { status: 'CANCELLED' }))).toEqual({ checked: 1, changed: 1, failed: 0 });
    expect(ws().plan).toBe('free');
  });
  it('확인되지 않고 남은 결제를 적용하고, 방금 만든 주문은 건드리지 않는다', async () => {
    order();
    expect(await at(NOW + 60_000, (id) => payment(id, 29_000))).toMatchObject({ checked: 0 });
    expect(await at(NOW + DAY, (id) => payment(id, 29_000))).toMatchObject({ checked: 1, changed: 1 });
    expect(ws()).toMatchObject({ plan: 'pro', plan_expires_at: NOW + 31 * DAY });
  });
  it('부분 환불을 늦게 발견해도 실제 환불 시각으로 계산한다', async () => {
    const first = await buy();
    await buy('pro', NOW + 5 * DAY);
    const cancellations = [{ status: 'FAILED', cancelledAt: new Date(NOW + 10 * DAY).toISOString() }, { status: 'SUCCEEDED', cancelledAt: new Date(NOW + 20 * DAY).toISOString() }];
    await at(NOW + 21 * DAY, (id) => payment(id, 29_000, id === first ? { status: 'PARTIAL_CANCELLED', cancellations } : {}));
    expect(left()).toBe(50);
    expect(await at(NOW + 22 * DAY, (id) => payment(id, 29_000, id === first ? { status: 'CANCELLED' } : {}))).toMatchObject({ changed: 1 });
    expect(left()).toBe(35);
  });
  it('문제없는 결제는 그대로 두고, 조회 실패는 이용권을 건드리지 않는다', async () => {
    await buy();
    expect(await at(NOW + DAY, (id) => payment(id, 29_000))).toEqual({ checked: 1, changed: 0, failed: 0 });
    expect(await at(NOW + DAY, () => { throw new Error('down'); })).toEqual({ checked: 0, changed: 0, failed: 1 });
    expect(left()).toBe(30);
  });
  it('테스트 결제로 받은 이용권은 테스트를 끄면 회수한다', async () => {
    const base = { BILLING_PROVIDER: 'portone_v2', NEXT_PUBLIC_PORTONE_STORE_ID: 'store-test', NEXT_PUBLIC_PORTONE_CHANNEL_KEY: 'channel-key-test', PORTONE_API_SECRET: 'x', PORTONE_WEBHOOK_SECRET: 'x' };
    const testing = { ...base, PORTONE_ALLOW_TEST_CHANNEL: 'true' };
    const { paymentId } = order();
    const p = payment(paymentId, 29_000, { channel: { type: 'TEST', key: 'channel-key-test' } });
    expect(settle(db, paymentId, p, { now: NOW, env: testing })).toBe('granted');
    await at(NOW + DAY, () => p, testing);
    expect(ws().plan).toBe('pro');
    await at(NOW + DAY, () => p, base);
    expect(ws()).toMatchObject({ plan: 'free', plan_expires_at: null });
  });
});

describe('웹훅', () => {
  const paid = (paymentId: string, type = 'Transaction.Paid') => ({ type, data: { paymentId } });
  it('같은 이벤트는 한 번만 처리한다', async () => {
    const { paymentId } = order();
    const fetchPayment = vi.fn(answer(payment(paymentId, 29_000)));
    expect(await handleWebhook(db, 'evt_1', paid(paymentId), { fetchPayment, now: NOW })).toBe('granted');
    expect(await handleWebhook(db, 'evt_1', paid(paymentId), { fetchPayment, now: NOW })).toBe('duplicate');
    expect(fetchPayment).toHaveBeenCalledTimes(1);
    expect(left()).toBe(30);
  });
  it('브라우저 확인과 웹훅이 함께 와도 30일이다', async () => {
    const paymentId = await buy();
    expect(await handleWebhook(db, 'evt_1', paid(paymentId), { fetchPayment: answer(payment(paymentId, 29_000)), now: NOW })).toBe('already_granted');
    expect(left()).toBe(30);
  });
  it('본문이 아니라 조회 결과를 믿는다', async () => {
    const { paymentId } = order();
    expect(await handleWebhook(db, 'evt_1', paid(paymentId, 'Transaction.Ready'), { fetchPayment: answer(payment(paymentId, 29_000, { status: 'READY' })) })).toBe('not_paid');
    expect(ws().plan).toBe('free');
  });
  it.each([['404', null], ['READY', 'READY']])('결제 완료 이벤트인데 조회가 %s이면 재전송을 받는다', async (_, status) => {
    const { paymentId } = order();
    const early = answer(status && payment(paymentId, 29_000, { status }) || null);
    await expectCode(() => handleWebhook(db, 'evt_1', paid(paymentId), { fetchPayment: early }), 'billing_unavailable');
    expect(await handleWebhook(db, 'evt_1', paid(paymentId), { fetchPayment: answer(payment(paymentId, 29_000)), now: NOW })).toBe('granted');
  });
  it.each(['PAID', 'PARTIAL_CANCELLED'])('전액 취소 이벤트인데 아직 %s로 조회되면 재전송을 받는다', async (status) => {
    const paymentId = await buy();
    const event = paid(paymentId, 'Transaction.Cancelled');
    await expectCode(() => handleWebhook(db, 'evt_1', event, { fetchPayment: answer(payment(paymentId, 29_000, { status })) }), 'billing_unavailable');
    expect(await handleWebhook(db, 'evt_1', event, { fetchPayment: answer(payment(paymentId, 29_000, { status: 'CANCELLED' })) })).toBe('refunded');
  });
  it('조회에 실패하면 기록하지 않아 다시 처리할 수 있다', async () => {
    const { paymentId } = order();
    const failing = portoneFetcher(process.env, async () => new Response('', { status: 500 }));
    await expectCode(() => handleWebhook(db, 'evt_1', paid(paymentId), { fetchPayment: failing }), 'billing_unavailable');
    expect(await handleWebhook(db, 'evt_1', paid(paymentId), { fetchPayment: answer(payment(paymentId, 29_000)), now: NOW })).toBe('granted');
  });
  it('다른 서비스의 결제나 관계없는 이벤트는 무시한다', async () => {
    const fetchPayment = vi.fn(answer(null));
    expect(await handleWebhook(db, 'evt_1', paid('other-app-1'), { fetchPayment })).toBe('ignored');
    expect(await handleWebhook(db, 'evt_2', { type: 'BillingKey.Issued', data: {} }, { fetchPayment })).toBe('ignored');
    expect(await handleWebhook(db, 'evt_3', null, { fetchPayment })).toBe('ignored');
    expect(fetchPayment).not.toHaveBeenCalled();
  });
  it('취소 이벤트로 이용권을 회수한다', async () => {
    const paymentId = await buy();
    expect(await handleWebhook(db, 'evt_1', paid(paymentId, 'Transaction.Cancelled'), { fetchPayment: answer(payment(paymentId, 29_000, { status: 'CANCELLED' })) })).toBe('refunded');
    expect(ws().plan).toBe('free');
  });
});

describe('웹훅 서명', () => {
  const secret = Buffer.from('some-key').toString('base64');
  const body = '{"type":"Transaction.Paid"}';
  const ts = String(Math.floor(NOW / 1000));
  const headers = (o: Record<string, string> = {}) => new Headers({ 'webhook-id': 'evt', 'webhook-timestamp': ts, 'webhook-signature': `v1,${signWebhook(secret, 'evt', ts, body)}`, ...o });
  it('올바른 서명을 받는다', () => {
    expect(verifyWebhook(secret, body, headers(), NOW)).toBe(true);
    expect(verifyWebhook(secret, body, headers({ 'webhook-signature': `v1,AAAA ${headers().get('webhook-signature')}` }), NOW)).toBe(true);
  });
  it('Standard Webhooks의 공개 예시와 일치한다', () =>
    expect(signWebhook(['whsec', 'MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'].join('_'), 'msg_p5jXN8AQM9LWM0D4loKWxJek', '1614265330', '{"test": 2432232314}')).toBe('g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE='));
  it('본문, 시각, 키가 다르면 거부한다', () => {
    expect(verifyWebhook(secret, `${body} `, headers(), NOW)).toBe(false);
    expect(verifyWebhook(secret, body, headers({ 'webhook-id': 'evt2' }), NOW)).toBe(false);
    expect(verifyWebhook(secret, body, headers(), NOW + 6 * 60_000)).toBe(false);
    expect(verifyWebhook(secret, body, headers(), NOW - 6 * 60_000)).toBe(false);
    expect(verifyWebhook(Buffer.from('other').toString('base64'), body, headers(), NOW)).toBe(false);
    expect(verifyWebhook('', body, headers(), NOW)).toBe(false);
    expect(verifyWebhook(secret, body, new Headers(), NOW)).toBe(false);
  });
});

describe('포트원 조회', () => {
  it('정해진 주소로 인증해 조회한다', async () => {
    const http = vi.fn(async (...args: [unknown, RequestInit?]) => (void args, Response.json({ id: 'p', status: 'PAID' })));
    await portoneFetcher(process.env, http as unknown as typeof fetch)('sugeum_a/b');
    expect(http.mock.calls[0]![0]).toBe('https://api.portone.io/payments/sugeum_a%2Fb');
    expect(http.mock.calls[0]![1]!.headers).toEqual({ Authorization: 'PortOne api-placeholder' });
  });
  it('없는 결제는 null, 장애는 billing_unavailable이다', async () => {
    expect(await portoneFetcher(process.env, async () => new Response('', { status: 404 }))('x')).toBeNull();
    await expectCode(() => portoneFetcher(process.env, async () => new Response('', { status: 401 }))('x'), 'billing_unavailable');
    await expectCode(() => portoneFetcher(process.env, async () => new Response('not json'))('x'), 'billing_unavailable');
    await expectCode(() => portoneFetcher(process.env, async () => Promise.reject(new Error('network')))('x'), 'billing_unavailable');
  });
});
