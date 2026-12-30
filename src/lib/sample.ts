import type { Dict } from './i18n';
import { calcTax } from './tax';

const PRICES = [1_200_000, 300_000] as const;

/** 샘플 청구서의 내용. Only fills the form: nothing is stored until the user saves it. */
export function sampleInvoice(d: Dict) {
  const { items, ...client } = d.sample;
  return {
    ...client,
    contactEmail: 'client@example.com',
    contactPhone: '010-0000-0000',
    items: PRICES.map((price, i) => ({ name: items[i] ?? '', quantity: '1', unitPrice: price.toLocaleString('ko-KR') })),
  };
}

export const SAMPLE_TOTAL = calcTax(PRICES[0] + PRICES[1], 'vat_extra').total;
