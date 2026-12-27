import { describe, expect, it } from 'vitest';
import { csvCell, toCsv } from '@/lib/csv';
import { addDays, daysBetween, isValidDate, kstDate, kstMonth, koreanDate } from '@/lib/dates';
import { allowSignup, billingMode, easyPayProviders, normalizeOrigin, secretEnv, validateEnv } from '@/lib/env';
import { attachment, isCrossSiteRequest, readBodyCapped, readJson } from '@/lib/http';
import { getDict, safeNextPath, toLocale } from '@/lib/i18n';
import { LEGAL, BUSINESS } from '@/lib/legal';
import { buildReminder, CHANNELS, REMINDER_KINDS, suggestKind, type ReminderContext } from '@/lib/reminders';
import { clientIp, LIMITS, rateLimit } from '@/lib/rate-limit';
import { normalizeBizNo, normalizeEmail, optionalPhone } from '@/lib/validate';
import { parseFilter } from '@/lib/filters';
import fs from 'node:fs';
import { testDb } from '../helpers';

const h = (o: Record<string, string>) => new Headers(o);

describe('접속 IP', () => {
  it('CF-Connecting-IP를 가장 먼저 쓴다', () => expect(clientIp(h({ 'cf-connecting-ip': '198.51.100.1', 'x-forwarded-for': '203.0.113.1' }))).toBe('198.51.100.1'));
  it('없으면 X-Forwarded-For의 첫 주소를 쓴다', () => expect(clientIp(h({ 'x-forwarded-for': '203.0.113.1, 10.0.0.1' }))).toBe('203.0.113.1'));
  it('IPv6도 받는다', () => expect(clientIp(h({ 'cf-connecting-ip': '2001:db8::1' }))).toBe('2001:db8::1'));
  it('주소가 아니면 버린다', () => expect(clientIp(h({ 'cf-connecting-ip': '<script>' }))).toBe('unknown'));
});

describe('요청 횟수 제한', () => {
  it('한도를 넘으면 막고, 시간이 지나면 다시 허용한다', () => {
    const db = testDb();
    expect([1, 2, 3].map(() => rateLimit(db, 'k', 2, 60, 1000).ok)).toEqual([true, true, false]);
    expect(rateLimit(db, 'other', 2, 60, 1000).ok).toBe(true);
    expect(rateLimit(db, 'k', 2, 60, 61_000).ok).toBe(true);
  });
  it('로그인, 가입, 거래처 제출에 한도가 있다', () => expect(Object.keys(LIMITS)).toEqual(expect.arrayContaining(['loginIp', 'loginEmail', 'signupIp', 'portalIp', 'portalInvoice'])));
});

describe('날짜 (한국 시각)', () => {
  it('UTC 15시부터 한국은 다음 날이다', () => {
    expect(kstDate(Date.UTC(2027, 2, 10, 14, 59))).toBe('2027-03-10');
    expect(kstDate(Date.UTC(2027, 2, 10, 15, 0))).toBe('2027-03-11');
  });
  it('이번 달의 경계를 한국 시각으로 자른다', () => expect(kstMonth(Date.UTC(2027, 1, 28, 15))).toMatchObject({ first: '2027-03-01', last: '2027-03-31', start: Date.UTC(2027, 1, 28, 15) }));
  it.each(['2027-02-29', '2027-13-01', '27-01-01', '', '2027-1-1'])('잘못된 날짜 %s', (v) => expect(isValidDate(v)).toBe(false));
  it('윤년을 안다', () => expect(isValidDate('2028-02-29')).toBe(true));
  it('날짜를 더하고 뺀다', () => {
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(daysBetween('2027-03-01', '2027-03-04')).toBe(3);
    expect(koreanDate('2027-03-10')).toBe('3월 10일(수)');
  });
});

describe('입력 검증', () => {
  it('사업자등록번호를 하이픈 형태로 바꾼다', () => {
    expect(normalizeBizNo('1234567891')).toBe('123-45-67891');
    expect(normalizeBizNo(BUSINESS.regNo)).toBe(BUSINESS.regNo);
  });
  it.each(['1234567890', '123', '', 'abc-de-fghij', '12345678912'])('검증번호가 틀린 %s', (v) => expect(() => normalizeBizNo(v)).toThrow());
  it('이메일을 정리한다', () => expect(normalizeEmail(' A@Example.com ')).toBe('a@example.com'));
  it.each(['a', 'a@b', 'a b@c.kr', '<a>@b.kr', 'a@b.kr,c@d.kr'])('잘못된 이메일 %s', (v) => expect(() => normalizeEmail(v)).toThrow());
  it('연락처는 비워둘 수 있다', () => {
    expect(optionalPhone('')).toBe('');
    expect(optionalPhone('010-1234-5678')).toBe('010-1234-5678');
    expect(() => optionalPhone('전화주세요')).toThrow();
  });
  it('목록 필터에서 이상한 값은 무시한다', () => {
    const get = (o: Record<string, string>) => (n: string) => o[n];
    expect(parseFilter(get({ status: "paid' OR 1=1", from: 'x', q: '  ' }))).toEqual({});
    expect(parseFilter(get({ status: 'unpaid', from: '2027-01-01', q: '오름' }))).toEqual({ status: 'unpaid', from: '2027-01-01', q: '오름' });
  });
});

describe('CSV', () => {
  it('UTF-8 BOM으로 시작한다', () => expect(Buffer.from(toCsv(['가'], [])).subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf])));
  it.each(['=1+1', '+82', '-cmd', '@SUM(A1)'])('수식 %s를 문자로 만든다', (v) => expect(csvCell(v)).toBe(`'${v}`));
  it('음수 금액은 숫자로 둔다', () => expect(csvCell(-500)).toBe('-500'));
  it('쉼표와 따옴표를 감싼다', () => expect(csvCell('가,"나"')).toBe('"가,""나"""'));
});

describe('독촉 문구', () => {
  const c: ReminderContext = { sellerName: '한결디자인', clientName: '오름커머스', contactName: '박서연', number: 'SM-0001', total: 1_100_000, dueDate: '2027-03-10', bank: '국민은행 123-456 (홍길동)', link: 'https://x.test/p/t', today: '2027-03-15' };
  for (const kind of REMINDER_KINDS)
    it.each(CHANNELS)(`${kind} · %s에 거래처명·금액·계좌·링크가 들어간다`, (channel) => {
      const m = buildReminder(kind, channel, c);
      for (const part of ['오름커머스', '1,100,000원', c.bank, c.link, '한결디자인']) expect(m.body).toContain(part);
      expect(m.body + m.subject).not.toMatch(/undefined|NaN|\{|\}/);
    });
  it('지난 일수를 알려준다', () => expect(buildReminder('overdue1', 'kakao', c).body).toContain('5일 지났습니다'));
  it('담당자명이 없으면 담당자님이라고 쓴다', () => expect(buildReminder('due', 'sms', { ...c, contactName: '' }).body).toContain('오름커머스 담당자님'));
  it.each([['2027-03-13', 'd3'], ['2027-03-10', 'due'], ['2027-03-09', 'overdue1'], ['2027-03-03', 'overdue2']])('예정일 %s → %s 추천', (due, kind) => expect(suggestKind(due, '2027-03-10')).toBe(kind));
});

describe('환경 설정', () => {
  const portone = { BILLING_PROVIDER: 'portone_v2', NEXT_PUBLIC_PORTONE_STORE_ID: 's', NEXT_PUBLIC_PORTONE_CHANNEL_KEY: 'c', PORTONE_API_SECRET: 'a', PORTONE_WEBHOOK_SECRET: 'w' };
  it('값이 모두 있어야 결제가 켜진다', () => {
    expect(billingMode(portone)).toBe('portone_v2');
    expect(billingMode({ ...portone, PORTONE_WEBHOOK_SECRET: '' })).toBe('off');
    expect(billingMode({ ...portone, PORTONE_API_SECRET: 'replace-with-your-portone-api-secret' })).toBe('off');
    expect(billingMode({ ...portone, BILLING_PROVIDER: '' })).toBe('off');
  });
  it('mock은 공개 주소에서 켜지지 않는다', () => {
    expect(billingMode({ BILLING_PROVIDER: 'portone_v2', BILLING_MODE: 'mock', APP_URL: 'http://localhost:3903' })).toBe('mock');
    expect(billingMode({ ...portone, BILLING_MODE: 'mock', APP_URL: 'https://sugeummate.aiautodeck.com' })).toBe('off');
  });
  it('ALLOW_SIGNUP을 읽는다', () => {
    expect(allowSignup({})).toBe(true);
    expect(allowSignup({ ALLOW_SIGNUP: 'false' })).toBe(false);
  });
  it('주소와 예시 값을 정리한다', () => {
    expect(normalizeOrigin('sugeummate.aiautodeck.com/path')).toBe('https://sugeummate.aiautodeck.com');
    expect(normalizeOrigin('javascript:alert(1)')).toBeNull();
    expect(secretEnv('X', { X: 'replace-with-x' })).toBe('');
  });
  it('경고에 비밀 값이 드러나지 않는다', () => expect(validateEnv({ ...portone, PORTONE_API_SECRET: 'super-private', CRON_SECRET: 'super-private' }).join()).not.toContain('super-private'));
  it('아는 간편결제만 받는다', () => expect(easyPayProviders({ NEXT_PUBLIC_PORTONE_EASY_PAY: 'tosspay, NOPE' })).toEqual(['TOSSPAY']));
  it('.env.example에 실제 비밀키로 오인될 값이 없다', () => expect(fs.readFileSync('.env.example', 'utf8')).not.toMatch(/sk_|whsec_|ghp_/));
});

describe('HTTP', () => {
  const req = (o: Record<string, string>) => new Request('https://a.test/', { method: 'POST', headers: o, body: 'x'.repeat(20) });
  it('다른 사이트에서 온 요청을 가려낸다', () => {
    expect(isCrossSiteRequest(req({ 'sec-fetch-site': 'same-origin' }), 'https://a.test')).toBe(false);
    expect(isCrossSiteRequest(req({ 'sec-fetch-site': 'same-site' }), 'https://a.test')).toBe(true);
    expect(isCrossSiteRequest(req({ origin: 'https://evil.test' }), 'https://a.test')).toBe(true);
    expect(isCrossSiteRequest(req({}), 'https://a.test')).toBe(true);
  });
  it('큰 본문은 읽다가 멈춘다', async () => expect(await readBodyCapped(req({}), 10)).toBeNull());
  it('JSON 객체가 아니면 받지 않는다', async () => {
    expect(await readJson(req({}))).toBeNull();
    expect(await readJson(new Request('https://a.test/', { method: 'POST', body: '[1]' }))).toBeNull();
  });
  it('한글 파일명을 안전하게 보낸다', () => expect(attachment('통장 "사본".pdf')).toMatch(/filename="[^"\u0080-\uffff]*"; filename\*=UTF-8''%ED/));
  it.each(['//evil.test', '/\\evil.test', 'https://evil.test', '', null])('외부 이동 %s를 막는다', (v) => expect(safeNextPath(v)).toBe('/'));
});

describe('언어·법적 고지', () => {
  it('기본은 한국어다', () => {
    expect(toLocale(undefined)).toBe('ko');
    expect(toLocale('en')).toBe('en');
    expect(getDict('ko').nav.login).toBe('로그인');
  });
  it('사업자 정보가 정확하다', () => expect(BUSINESS).toMatchObject({ representative: '손동현', regNo: '253-46-00451', mailOrderNo: '2019-서울구로-2074' }));
  it('결제 위탁사를 밝힌다', () => expect(JSON.stringify(LEGAL.privacy)).toMatch(/주식회사 포트원\(PortOne\).*한국정보통신/));
  it('국외 이전 국가명을 밝힌다', () => {
    const privacy = JSON.stringify(LEGAL.privacy);
    expect(privacy).toContain('Hostinger International Ltd.(인도네시아 자카르타)');
    expect(privacy).toContain('Cloudflare, Inc.(미국)');
  });
  it('청약철회와 부분환불 기준이 있다', () => expect(JSON.stringify(LEGAL.refund)).toMatch(/7일.*남은 일수 ÷ 30일/));
  it('환불 예시 금액이 맞다', () => expect(Math.ceil((29_000 * 20) / 30)).toBe(19_334));
});

it('헤더 버튼 글자색이 .nav a에 덮이지 않는다', () => {
  const css = fs.readFileSync('src/app/globals.css', 'utf8');
  expect(css).toMatch(/\.nav a\.btn[^{]*\{[^}]*color: #fff/);
  expect(css.indexOf('.nav a.btn')).toBeGreaterThan(css.indexOf('.nav a {'));
});
