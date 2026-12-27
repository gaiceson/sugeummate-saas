import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as cron } from '@/app/api/cron/overdue-check/route';
import { GET as lang } from '@/app/api/lang/route';
import { GET as portalFile } from '@/app/api/p/[token]/files/[kind]/route';
import { POST as webhook } from '@/app/api/webhooks/portone/route';
import { signWebhook } from '@/lib/billing/portone';
import { addDays, kstDate } from '@/lib/dates';
import { setDbForTests, type Db } from '@/lib/db';
import { uploadFile } from '@/lib/services/workspace';
import { ACTOR, context, issue, makeTenant, PDF, read, testDb } from '../helpers';

let db: Db;
beforeEach(() => setDbForTests((db = testDb())));
afterEach(() => setDbForTests(undefined));

describe('POST /api/cron/overdue-check', () => {
  const call = (headers: Record<string, string> = {}) => cron(new Request('http://x/', { method: 'POST', headers }));
  it('비밀 값이 없거나 틀리면 401이다', async () => {
    expect((await call()).status).toBe(401);
    expect((await call({ authorization: 'Bearer nope' })).status).toBe(401);
  });
  it('CRON_SECRET이 비어 있으면 빈 값으로도 통과하지 못한다', async () => {
    const saved = process.env.CRON_SECRET;
    process.env.CRON_SECRET = '';
    expect((await call({ authorization: 'Bearer ' })).status).toBe(401);
    process.env.CRON_SECRET = saved;
  });
  it('만기가 지난 청구서를 연체로 바꾼다', async () => {
    const a = await makeTenant(db);
    const past = Date.now() - 10 * 86_400_000;
    const { id } = issue(db, a, { dueDate: addDays(kstDate(past), 3) }, past);
    const res = await call({ authorization: `Bearer ${process.env.CRON_SECRET}` });
    expect(await res.json()).toEqual({ ok: true, overdue: 1, payments: { checked: 0, changed: 0, failed: 0 } });
    expect(read(db, id).status).toBe('overdue');
    expect((await call({ 'x-cron-secret': process.env.CRON_SECRET! })).status).toBe(200);
  });
});

describe('POST /api/webhooks/portone', () => {
  const send = (body: string, sign = true) => {
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = sign ? signWebhook(process.env.PORTONE_WEBHOOK_SECRET!, 'evt', ts, body) : 'AAAA';
    return webhook(new Request('http://x/', { method: 'POST', body, headers: { 'webhook-id': 'evt', 'webhook-timestamp': ts, 'webhook-signature': `v1,${signature}` } }));
  };
  const events = () => (db.prepare('SELECT COUNT(*) AS n FROM billing_events').get() as { n: number }).n;
  it('서명이 틀리면 401이고 기록하지 않는다', async () => {
    expect((await send('{}', false)).status).toBe(401);
    expect(events()).toBe(0);
  });
  it('서명이 맞으면 처리하고 재전송은 중복으로 답한다', async () => {
    const body = '{"type":"Transaction.Paid","data":{"paymentId":"other"}}';
    expect(await (await send(body)).json()).toEqual({ ok: true, outcome: 'ignored' });
    expect(await (await send(body)).json()).toEqual({ ok: true, outcome: 'duplicate' });
    expect(events()).toBe(1);
  });
  it('JSON이 아니면 400, 너무 크면 413이다', async () => {
    expect((await send('nope')).status).toBe(400);
    expect((await send('x'.repeat(70_000))).status).toBe(413);
  });
});

describe('거래처 파일 내려받기', () => {
  const get = (token: string, kind: string) => portalFile(new Request('http://x/', { headers: { 'cf-connecting-ip': '198.51.100.9' } }), { params: Promise.resolve({ token, kind }) });
  it('첨부 파일로만 보내고 추측한 주소는 404다', async () => {
    const a = await makeTenant(db, { tier: 'pro' });
    uploadFile(db, context(db, a.user.id), ACTOR, 'bankbook', { name: '통장.pdf', bytes: PDF });
    const { token } = issue(db, a, { dueDate: '2099-01-01' });
    const res = await get(token, 'bankbook');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    for (const [t, k] of [[token, 'biz_license'], [token, '../../x'], ['bad', 'bankbook']] as const) expect((await get(t, k)).status).toBe(404);
  });
});

it('언어 전환은 우리 사이트 안으로만 이동한다', () => {
  const to = (next: string) => lang(new Request(`http://x/api/lang?l=en&next=${encodeURIComponent(next)}`)).headers;
  expect(to('/terms').get('location')).toBe('/terms');
  expect(to('/terms').get('set-cookie')).toContain('sm_lang=en');
  expect(to('//evil.test').get('location')).toBe('/');
});
