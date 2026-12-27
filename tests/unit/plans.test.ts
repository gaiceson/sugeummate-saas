import { describe, expect, it } from 'vitest';
import { effectivePlan, limitsFor, passPeriods, replayPasses, type Pass, type PlanState } from '@/lib/plans';
import { DAY, NOW } from '../helpers';

const free: PlanState = { plan: 'free', plan_expires_at: null };
const until = (plan: 'pro' | 'business', days: number): PlanState => ({ plan, plan_expires_at: NOW + days * DAY });
const daysLeft = (s: PlanState) => (s.plan_expires_at! - NOW) / DAY;

const buy = (id: string, tier: 'pro' | 'business', day: number, endedDay?: number): Pass => ({ id, tier, at: NOW + day * DAY, endedAt: endedDay === undefined ? null : NOW + endedDay * DAY });

describe('이용권', () => {
  it('이용권이 없으면 Free다', () => expect(replayPasses([])).toEqual(free));
  it('처음 사면 30일이다', () => expect(replayPasses([buy('a', 'pro', 0)])).toEqual(until('pro', 30)));
  it('남은 기간에 30일을 더한다', () => expect(replayPasses([buy('a', 'pro', 0), buy('b', 'pro', 18)])).toEqual(until('pro', 60)));
  it('이미 끝난 이용권은 더하지 않는다', () => expect(replayPasses([buy('a', 'pro', 0), buy('b', 'pro', 33)])).toEqual(until('pro', 63)));
  it('Pro의 남은 기간은 가격 비율로 Business 기간이 된다', () => {
    const s = replayPasses([buy('a', 'pro', 0), buy('b', 'business', 10)]);
    expect(s.plan).toBe('business');
    expect(daysLeft(s)).toBeCloseTo(40 + (20 * 29) / 49, 5);
  });
  it('Business 이용 중 들어온 Pro 결제도 값만큼 인정한다', () => {
    const s = replayPasses([buy('a', 'business', 0), buy('b', 'pro', 20)]);
    expect(s.plan).toBe('business');
    expect(daysLeft(s)).toBeCloseTo(30 + (30 * 29) / 49, 5);
  });
  it('첫 이용권을 부분 환불해도 따로 산 30일은 그대로다', () => expect(replayPasses([buy('a', 'pro', 0, 20), buy('b', 'pro', 5)])).toEqual(until('pro', 50)));
  it('시작하지 않은 연장분을 환불하면 쓰던 이용권만 남는다', () => expect(replayPasses([buy('a', 'pro', 0), buy('b', 'pro', 5, 20)])).toEqual(until('pro', 30)));
  it('다 쓴 이용권의 환불은 남은 기간을 줄이지 않는다', () => expect(replayPasses([buy('a', 'pro', 0, 40), buy('b', 'pro', 5)])).toEqual(until('pro', 60)));
  it('하나뿐인 이용권을 부분 환불하면 바로 Free다', () => expect(replayPasses([buy('a', 'pro', 0, 3)])).toEqual(free));
  it('업그레이드를 부분 환불하면 멈춰 있던 Pro 기간이 이어진다', () => {
    const s = replayPasses([buy('a', 'pro', 0), buy('b', 'business', 10, 15)]);
    expect(s.plan).toBe('pro');
    expect(daysLeft(s)).toBeCloseTo(35, 5);
  });
  it('Business 연장분은 환산된 Pro 기간보다 먼저 쓴다', () => {
    const s = replayPasses([buy('a', 'pro', 0), buy('b', 'business', 1), buy('c', 'business', 2, 35)]);
    expect(s.plan).toBe('pro');
    expect(daysLeft(s)).toBeCloseTo(35 + 29, 5);
  });
  it('업그레이드에 합쳐진 Pro만 환불하면 Business 30일이 남는다', () => expect(replayPasses([buy('a', 'pro', 0, 15), buy('b', 'business', 10)])).toEqual(until('business', 40)));
  describe('건별 사용 기간', () => {
    const days = (...passes: Pass[]) => Object.fromEntries([...passPeriods(passes)].map(([id, p]) => [id, p === 'merged' ? p : [(p.start - NOW) / DAY, (p.end - NOW) / DAY].map((n) => Math.round(n * 10) / 10)]));
    it('연장분은 앞 이용권이 끝난 뒤에 시작한다', () => expect(days(buy('a', 'pro', 0), buy('b', 'pro', 18))).toEqual({ a: [0, 30], b: [30, 60] }));
    it('끝난 뒤 다시 사면 산 날부터다', () => expect(days(buy('a', 'pro', 0), buy('b', 'pro', 33))).toEqual({ a: [0, 30], b: [33, 63] }));
    it('업그레이드하면 Pro는 그날 끝나고 남은 기간은 Business에 더해진다', () => expect(days(buy('a', 'pro', 0), buy('b', 'business', 10))).toEqual({ a: [0, 10], b: [10, 51.8] }));
    it('업그레이드한 뒤 연장하면 더해진 기간은 마지막 이용권에 붙는다', () => expect(days(buy('a', 'pro', 0), buy('b', 'business', 10), buy('c', 'business', 20))).toEqual({ a: [0, 10], b: [10, 40], c: [40, 81.8] }));
    it('시작하지 않은 Pro 연장분은 Business 기간에 통째로 합쳐진다', () => expect(days(buy('a', 'pro', 0), buy('b', 'pro', 5), buy('c', 'business', 10))).toEqual({ a: [0, 10], b: 'merged', c: [10, 69.6] }));
    it('합쳐졌던 연장분도 업그레이드를 부분 환불하면 제 기간을 찾는다', () => expect(days(buy('a', 'pro', 0), buy('b', 'pro', 5), buy('c', 'business', 10, 15))).toEqual({ a: [0, 35], b: [35, 65], c: [10, 15] }));
    it('부분 환불하면 그날 끝난다', () => expect(days(buy('a', 'pro', 0, 3))).toEqual({ a: [0, 3] }));
    it('업그레이드를 부분 환불하면 Pro가 다시 이어진다', () => expect(days(buy('a', 'pro', 0), buy('b', 'business', 10, 15))).toEqual({ a: [0, 35], b: [10, 15] }));
    it('시작 전에 환불한 연장분은 기간이 없다', () => expect(days(buy('a', 'pro', 0), buy('b', 'pro', 5, 20))).toEqual({ a: [0, 30] }));
  });
  it('만료되면 Free 한도로 돌아간다', () => {
    expect(effectivePlan(until('business', 1), NOW)).toBe('business');
    expect(effectivePlan(until('business', 0), NOW)).toBe('free');
    expect(limitsFor(until('business', 0), NOW)).toMatchObject({ activeInvoices: 5, csv: false, team: false });
  });
  it('요금제별 기능이 다르다', () => {
    expect(limitsFor(until('pro', 1), NOW)).toEqual({ activeInvoices: 100, attachments: true, csv: true, branding: false, team: false });
    expect(limitsFor(until('business', 1), NOW)).toEqual({ activeInvoices: Infinity, attachments: true, csv: true, branding: true, team: true });
  });
});
