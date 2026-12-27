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

export interface Pass {
  id: string;
  tier: Tier;
  at: number;
  /** When a partial refund ended it: the time used until then stays used, the rest is taken back. */
  endedAt: number | null;
}

/** Business 1일은 Pro 1일보다 비싸므로, Pro 기간을 Business 기간으로 바꿀 때 가격 비율을 곱한다. */
const PRO_TO_BUSINESS = PRICES.pro / PRICES.business;

/**
 * Works out the plan from the passes a workspace holds, by replaying them in order.
 * Same tier: remaining time + 30 days, used oldest first. Different tier: the result is the higher tier, the
 * Business pass is used first, and time bought at the Pro price is converted by value. Every pass keeps its own
 * remaining time, so ending one never touches time that was paid for with another.
 * `onUse` is told, in order of time, which pass each stretch is used from and on which plan.
 */
export function replayPasses(passes: readonly Pass[], onUse?: (id: string, from: number, to: number, plan: Plan) => void): PlanState {
  let plan: Plan = 'free';
  let clock = 0;
  let left: { id: string; tier: Tier; ms: number }[] = [];

  const advance = (to: number) => {
    let gone = to - clock;
    let from = clock;
    clock = to;
    for (const s of left) {
      const used = Math.min(s.ms, gone);
      if (used > 0) onUse?.(s.id, from, from + used, plan);
      from += used;
      s.ms -= used;
      gone -= used;
    }
    left = left.filter((s) => s.ms > 0);
    if (left.length === 0) plan = 'free';
  };

  const events = passes
    .flatMap((p) => [{ p, at: p.at, end: false }, ...(p.endedAt === null ? [] : [{ p, at: p.endedAt, end: true }])])
    .sort((a, b) => a.at - b.at || Number(a.end) - Number(b.end));
  for (const { p, at, end } of events) {
    advance(at);
    if (end) {
      const had = left.some((s) => s.id === p.id);
      left = left.filter((s) => s.id !== p.id);
      if (left.length === 0) plan = 'free';
      else if (had && p.tier === 'business' && !left.some((s) => s.tier === 'business')) {
        // The upgrade is gone: what is left was bought as Pro and becomes Pro time again.
        plan = 'pro';
        for (const s of left) s.ms = Math.round(s.ms / PRO_TO_BUSINESS);
      }
      continue;
    }
    const pass = { id: p.id, tier: p.tier, ms: PASS_DAYS * DAY_MS };
    if (plan === 'pro' && p.tier === 'business') {
      for (const s of left) s.ms = Math.floor(s.ms * PRO_TO_BUSINESS);
      left.unshift(pass);
    } else {
      if (plan === 'business' && p.tier === 'pro') pass.ms = Math.floor(pass.ms * PRO_TO_BUSINESS);
      // 산 순서대로 쓰되, Business 이용권은 환산된 Pro 기간보다 먼저 쓴다.
      const firstPro = p.tier === 'business' ? left.findIndex((s) => s.tier === 'pro') : -1;
      left.splice(firstPro < 0 ? left.length : firstPro, 0, pass);
    }
    if (plan !== 'business') plan = p.tier;
  }
  if (left.length === 0) return { plan: 'free', plan_expires_at: null };
  let end = clock;
  for (const s of left) {
    onUse?.(s.id, end, end + s.ms, plan);
    end += s.ms;
  }
  return { plan, plan_expires_at: end };
}

export interface Period {
  start: number;
  end: number;
}

/**
 * When each pass is used, for the payment history. A Pro pass that was upgraded ends at the upgrade: what was
 * left of it lengthens the Business pass, as the pricing notes say. One upgraded before it began is `merged` as a
 * whole. A pass refunded before it began has no entry.
 */
export function passPeriods(passes: readonly Pass[]): Map<string, Period | 'merged'> {
  const tier = new Map(passes.map((p) => [p.id, p.tier]));
  const periods = new Map<string, Period | 'merged'>();
  let last: { id: string; period: Period } | null = null;
  replayPasses(passes, (id, start, end, plan) => {
    if (last && last.id !== id && plan === 'business' && tier.get(id) === 'pro') {
      last.period.end = end;
      if (!periods.has(id)) periods.set(id, 'merged');
      return;
    }
    const own = periods.get(id);
    const period = own && own !== 'merged' ? own : { start, end };
    period.end = end;
    periods.set(id, period);
    last = { id, period };
  });
  return periods;
}
