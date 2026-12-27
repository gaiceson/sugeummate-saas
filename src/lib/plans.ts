export type Tier = 'pro' | 'business';
export type Plan = 'free' | Tier;

export const PASS_DAYS = 30;
export const DAY_MS = 86_400_000;
/** 30일 이용권 가격 (원, 부가세 포함). */
export const PRICES: Record<Tier, number> = { pro: 29_000, business: 49_000 };

export interface PlanLimits {
  /** 입금완료 전 청구서(작성중 포함) 최대 건수. */
  activeInvoices: number;
  attachments: boolean;
  csv: boolean;
  branding: boolean;
  team: boolean;
}

export const LIMITS_BY_PLAN: Record<Plan, PlanLimits> = {
  free: { activeInvoices: 5, attachments: false, csv: false, branding: false, team: false },
  pro: { activeInvoices: 100, attachments: true, csv: true, branding: false, team: false },
  business: { activeInvoices: Infinity, attachments: true, csv: true, branding: true, team: true },
};

export function isTier(v: unknown): v is Tier {
  return v === 'pro' || v === 'business';
}

export interface PlanState {
  plan: Plan;
  plan_expires_at: number | null;
}

/** A pass counts only until it expires; afterwards the workspace is on Free again. */
export function effectivePlan(w: PlanState, now: number = Date.now()): Plan {
  return w.plan !== 'free' && w.plan_expires_at !== null && w.plan_expires_at > now ? w.plan : 'free';
}

export function limitsFor(w: PlanState, now?: number): PlanLimits {
  return LIMITS_BY_PLAN[effectivePlan(w, now)];
}

/**
 * Adds one 30-day pass at time `at`.
 * Same tier: remaining time + 30 days. Different tier: the result is the higher tier, and the time
 * bought at the lower price is converted by value, so cheap days never become expensive days 1:1.
 */
export function applyPass(state: PlanState, tier: Tier, at: number): { plan: Tier; plan_expires_at: number } {
  const pass = PASS_DAYS * DAY_MS;
  const current = effectivePlan(state, at);
  if (current === 'free') return { plan: tier, plan_expires_at: at + pass };
  const remaining = state.plan_expires_at! - at;
  if (current === tier) return { plan: tier, plan_expires_at: at + remaining + pass };
  const cheap = Math.floor((current === 'pro' ? remaining : pass) * (PRICES.pro / PRICES.business));
  return { plan: 'business', plan_expires_at: at + cheap + (current === 'pro' ? pass : remaining) };
}
