import { describe, expect, it } from 'vitest';
import { applyPass, effectivePlan, limitsFor, type PlanState } from '@/lib/plans';
import { DAY, NOW } from '../helpers';

const free: PlanState = { plan: 'free', plan_expires_at: null };
const until = (plan: 'pro' | 'business', days: number): PlanState => ({ plan, plan_expires_at: NOW + days * DAY });
const daysLeft = (s: PlanState) => (s.plan_expires_at! - NOW) / DAY;

describe('이용권', () => {
  it('처음 사면 30일이다', () => expect(applyPass(free, 'pro', NOW)).toEqual(until('pro', 30)));
  it('남은 기간에 30일을 더한다', () => expect(applyPass(until('pro', 12), 'pro', NOW)).toEqual(until('pro', 42)));
  it('이미 끝난 이용권은 더하지 않는다', () => expect(applyPass(until('pro', -3), 'pro', NOW)).toEqual(until('pro', 30)));
  it('Pro의 남은 기간은 가격 비율로 Business 기간이 된다', () => {
    const s = applyPass(until('pro', 49), 'business', NOW);
    expect(s.plan).toBe('business');
    expect(daysLeft(s)).toBeCloseTo(59, 5);
  });
  it('Business 이용 중 들어온 Pro 결제도 값만큼 인정한다', () => {
    const s = applyPass(until('business', 10), 'pro', NOW);
    expect(s.plan).toBe('business');
    expect(daysLeft(s)).toBeCloseTo(10 + (30 * 29) / 49, 5);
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
