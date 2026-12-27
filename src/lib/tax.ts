export const TAX_MODES = ['vat_extra', 'vat_included', 'withholding'] as const;
export type TaxMode = (typeof TAX_MODES)[number];

export function isTaxMode(v: unknown): v is TaxMode {
  return (TAX_MODES as readonly unknown[]).includes(v);
}

export interface TaxBreakdown {
  /** 공급가액 (3.3% 모드에서는 용역대금). */
  supply: number;
  vat: number;
  /** 원천징수 합계 = 소득세 + 지방소득세. */
  withholding: number;
  incomeTax: number;
  localTax: number;
  /** 거래처가 실제로 입금할 금액. */
  total: number;
}

/** 1,000억 원 미만. Far below where integer arithmetic would lose precision. */
export const MAX_AMOUNT = 99_999_999_999;

/** 국고금 관리법에 따른 10원 미만 절사. */
const floor10 = (n: number) => Math.floor(n / 10) * 10;

/**
 * 품목 합계(원, 정수)로 세액을 계산한다.
 * - vat_extra: 부가세 = 공급가액의 10%, 원 미만 절사
 * - vat_included: 공급가액 = 합계 ÷ 1.1 반올림, 부가세 = 나머지 (합계가 1원도 어긋나지 않는다)
 * - withholding: 소득세 3%와 지방소득세(소득세의 10%)를 각각 10원 미만 절사 후 공제
 */
export function calcTax(sum: number, mode: TaxMode): TaxBreakdown {
  if (!Number.isSafeInteger(sum) || sum < 0) throw new RangeError('sum must be a non-negative integer');
  if (mode === 'vat_extra') {
    const vat = Math.floor(sum / 10);
    return { supply: sum, vat, withholding: 0, incomeTax: 0, localTax: 0, total: sum + vat };
  }
  if (mode === 'vat_included') {
    const supply = Math.round((sum * 10) / 11);
    return { supply, vat: sum - supply, withholding: 0, incomeTax: 0, localTax: 0, total: sum };
  }
  const incomeTax = floor10((sum * 3) / 100);
  const localTax = floor10(incomeTax / 10);
  const withholding = incomeTax + localTax;
  return { supply: sum, vat: 0, withholding, incomeTax, localTax, total: sum - withholding };
}

/** 품목 금액들의 합계. Null when a line or the sum is over the limit, or the sum is negative. */
export function sumAmounts(amounts: readonly number[]): number | null {
  const sum = amounts.reduce((a, n) => a + n, 0);
  return sum < 0 || sum > MAX_AMOUNT || amounts.some((n) => Math.abs(n) > MAX_AMOUNT) ? null : sum;
}

/** "1.5" → 150. Null unless it is a positive number with at most two decimals. */
export function parseQuantity(raw: unknown): number | null {
  const s = String(raw ?? '').replace(/,/g, '').trim();
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) return null;
  const [int, frac = ''] = s.split('.');
  const v = Number(int) * 100 + Number(frac.padEnd(2, '0'));
  return v > 0 ? v : null;
}

/** "1,200,000" → 1200000. Negative values are allowed so that a discount can be its own line. */
export function parseWon(raw: unknown): number | null {
  const s = String(raw ?? '').replace(/[,\s원]/g, '');
  return /^-?\d{1,11}$/.test(s) ? Number(s) : null;
}

/** 수량 × 단가, 원 미만 반올림. BigInt keeps the product exact. */
export function lineAmount(quantityX100: number, unitPrice: number): number {
  const p = BigInt(quantityX100) * BigInt(unitPrice);
  const abs = p < 0n ? -p : p;
  const rounded = Number((abs + 50n) / 100n);
  return p < 0n && rounded !== 0 ? -rounded : rounded;
}

export function formatQuantity(x100: number): string {
  return (x100 / 100).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
}

export function formatWon(n: number): string {
  return `${n.toLocaleString('ko-KR')}원`;
}
