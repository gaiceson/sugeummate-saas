import { describe, expect, it } from 'vitest';
import { calcTax, formatQuantity, formatWon, lineAmount, parseQuantity, parseWon, MAX_AMOUNT, sumAmounts } from '@/lib/tax';

describe('부가세 별도', () => {
  it.each([
    [1_000_000, 100_000, 1_100_000],
    [999, 99, 1_098],
    [9, 0, 9],
    [0, 0, 0],
    [12_345_678, 1_234_567, 13_580_245],
  ])('%i원 → 부가세 %i, 합계 %i', (sum, vat, total) => {
    expect(calcTax(sum, 'vat_extra')).toMatchObject({ supply: sum, vat, withholding: 0, total });
  });
});

describe('부가세 포함', () => {
  it.each([
    [1_100_000, 1_000_000, 100_000],
    [10_000, 9_091, 909],
    [1, 1, 0],
    [55_555, 50_505, 5_050],
  ])('%i원 → 공급가액 %i, 부가세 %i', (sum, supply, vat) => {
    expect(calcTax(sum, 'vat_included')).toMatchObject({ supply, vat, total: sum });
  });
  it('공급가액과 부가세의 합이 언제나 청구액과 같다', () => {
    for (let n = 1; n < 5_000; n += 7) {
      const t = calcTax(n, 'vat_included');
      expect(t.supply + t.vat).toBe(n);
    }
  });
});

describe('3.3% 원천징수', () => {
  it.each([
    [1_000_000, 30_000, 3_000, 967_000],
    [1_234_567, 37_030, 3_700, 1_193_837],
    [300, 0, 0, 300],
    [500_000, 15_000, 1_500, 483_500],
  ])('%i원 → 소득세 %i, 지방소득세 %i, 입금액 %i', (sum, incomeTax, localTax, total) => {
    expect(calcTax(sum, 'withholding')).toEqual({ supply: sum, vat: 0, incomeTax, localTax, withholding: incomeTax + localTax, total });
  });
  it('세액은 10원 단위로 떨어진다', () => {
    for (let n = 1; n < 3_000_000; n += 98_765) expect(calcTax(n, 'withholding').withholding % 10).toBe(0);
  });
});

it('정수가 아니거나 음수인 합계는 거부한다', () => {
  expect(() => calcTax(1.5, 'vat_extra')).toThrow(RangeError);
  expect(() => calcTax(-1, 'vat_extra')).toThrow(RangeError);
});

describe('입력 해석', () => {
  it.each([['1', 100], ['1.5', 150], ['0.25', 25], ['1,000', 100_000], ['999999.99', 99_999_999]])('수량 %s', (raw, v) => expect(parseQuantity(raw)).toBe(v));
  it.each(['0', '-1', '1.234', 'abc', '', null, '1e3', 'Infinity'])('잘못된 수량 %s', (raw) => expect(parseQuantity(raw)).toBeNull());
  it.each([['1,200,000', 1_200_000], ['50000원', 50_000], ['-30,000', -30_000], [' 10 ', 10]])('단가 %s', (raw, v) => expect(parseWon(raw)).toBe(v));
  it.each(['', '1.5', 'abc', '1e9', '999999999999', undefined])('잘못된 단가 %s', (raw) => expect(parseWon(raw)).toBeNull());
});

describe('품목 금액', () => {
  it('원 미만은 반올림한다', () => {
    expect(lineAmount(150, 33)).toBe(50);
    expect(lineAmount(33, 100)).toBe(33);
  });
  it('할인도 같은 방식으로 반올림한다', () => expect(lineAmount(150, -33)).toBe(-50));
  it('큰 수에서도 정확하다', () => expect(lineAmount(99_999_999, 99_999_999_999)).toBe(Number((99_999_999n * 99_999_999_999n + 50n) / 100n)));
});

it('원화와 수량을 표시한다', () => {
  expect(formatWon(1_234_567)).toBe('1,234,567원');
  expect(formatQuantity(150)).toBe('1.5');
});

describe('합계 한도', () => {
  it('한도 안의 합계를 낸다', () => expect(sumAmounts([1000, -200])).toBe(800));
  it.each([[[MAX_AMOUNT, 1]], [[MAX_AMOUNT + 1, -10]], [[-1]], [[lineAmount(10_000_000, 99_999_999_999)]]])('%j는 계산하지 않는다', (amounts) => expect(sumAmounts(amounts)).toBeNull());
});
