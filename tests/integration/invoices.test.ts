import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db';
import { exportCsv } from '@/lib/services/export';
import { countActive, createInvoice, deleteInvoice, deriveStatus, getInvoice, getInvoiceDetail, getProgress, getSummary, listInvoices, markOverdue, markPaid, markTaxIssued, publishInvoice, rejectReport, reissueLink, reopenInvoice, taxRef, updateInvoice } from '@/lib/services/invoices';
import { getPortal, isPreviewBot, loadPortalFile, recordView, reportPayment, requestTaxInvoice } from '@/lib/services/portal';
import { loadFile, removeFile, updateSettings, uploadFile } from '@/lib/services/workspace';
import { saveFile } from '@/lib/files/storage';
import type { AuthContext } from '@/lib/types';
import { ACTOR, BIZ_NO, context, DAY, expectCode, input, issue, makeTenant, NOW, PDF, PNG, read, setPlan, testDb, tokenOf } from '../helpers';

let db: Db;
let a: AuthContext;
beforeEach(async () => {
  db = testDb();
  a = await makeTenant(db);
});
const ws = () => a.workspace.id;
const report = (token: string, o = {}, now = NOW) => reportPayment(db, token, { payerName: '오름', paidAt: '2027-03-10T11:00', amount: 1_100_000, ...o }, '198.51.100.1', now);
const ask = (token: string, o = {}) => requestTaxInvoice(db, token, { bizNo: BIZ_NO, company: '오름', email: 'tax@example.com', ...o }, '198.51.100.1', NOW);
const UA = 'Mozilla/5.0 Chrome/140';

describe('청구서 작성', () => {
  it('세액과 입금액을 서버에서 계산하고 번호를 붙인다', () => {
    const id = createInvoice(db, ws(), ACTOR, input(), { now: NOW });
    expect(read(db, id)).toMatchObject({ number: 'SM-0001', status: 'draft', supply_amount: 1_000_000, vat_amount: 100_000, total_amount: 1_100_000, issue_date: '2027-03-10' });
    expect(read(db, createInvoice(db, ws(), ACTOR, input(), { now: NOW })).number).toBe('SM-0002');
  });
  it('3.3% 공제 건은 세금계산서 대상이 아니다', () => expect(read(db, issue(db, a, { taxMode: 'withholding', taxInvoice: true }).id)).toMatchObject({ withholding_amount: 33_000, total_amount: 967_000, tax_invoice: 0 }));
  it('할인 품목을 더한다', () => expect(read(db, issue(db, a, { items: [{ name: 'A', quantity: '2.5', unitPrice: '100000' }, { name: '할인', quantity: '1', unitPrice: '-50000' }] }).id).supply_amount).toBe(200_000));
  it.each([
    [{ items: [] }, 'items_required'],
    [{ items: 'x' }, 'items_required'],
    [{ items: [{ name: '', quantity: '1', unitPrice: '1' }] }, 'item_invalid'],
    [{ items: [{ name: 'A', quantity: '0', unitPrice: '1' }] }, 'item_invalid'],
    [{ items: [null] }, 'item_invalid'],
    [{ items: [{ name: 'A', quantity: '1', unitPrice: '-1' }] }, 'amount_invalid'],
    [{ items: [{ name: 'A', quantity: '999999', unitPrice: '99999999999' }] }, 'amount_invalid'],
    [{ items: Array.from({ length: 51 }, () => ({ name: 'A', quantity: '1', unitPrice: '1' })) }, 'too_many_items'],
    [{ clientName: ' ' }, 'name_required'],
    [{ taxMode: 'none' }, 'tax_mode_invalid'],
    [{ dueDate: '2027-02-30' }, 'date_invalid'],
    [{ contactEmail: 'nope' }, 'email_invalid'],
  ] as const)('잘못된 입력 %j → %s', (o, code) => expectCode(() => createInvoice(db, ws(), ACTOR, input(o as object), { now: NOW }), code));
  it('계좌가 없으면 발행할 수 없고, 실패하면 아무것도 남지 않는다', async () => {
    const b = await makeTenant(db, { bank: false });
    await expectCode(() => createInvoice(db, b.workspace.id, ACTOR, input(), { publish: true, now: NOW }), 'bank_required');
    expect(listInvoices(db, b.workspace.id).total).toBe(0);
  });
  it('지난 날짜를 마감일로 발행할 수 없다', () => expectCode(() => issue(db, a, { dueDate: '2027-03-09' }), 'date_invalid'));
  it('두 번 발행할 수 없다', () => expectCode(() => publishInvoice(db, ws(), ACTOR, issue(db, a).id, NOW), 'invalid_state'));
});

describe('요금제 한도', () => {
  it('Free는 활성 청구서 5건까지이고, 입금완료하면 자리가 난다', async () => {
    const ids = Array.from({ length: 5 }, () => issue(db, a).id);
    await expectCode(() => issue(db, a), 'limit_invoices');
    markPaid(db, ws(), ACTOR, ids[0]!, NOW);
    issue(db, a);
    expect(countActive(db, ws())).toBe(5);
    await expectCode(() => reopenInvoice(db, ws(), ACTOR, ids[0]!, NOW), 'limit_invoices');
  });
  it('Pro는 100건까지, Business는 제한이 없다', async () => {
    setPlan(db, ws(), 'pro');
    for (let i = 0; i < 100; i++) createInvoice(db, ws(), ACTOR, input(), { now: NOW });
    await expectCode(() => createInvoice(db, ws(), ACTOR, input(), { now: NOW }), 'limit_invoices');
    setPlan(db, ws(), 'business');
    createInvoice(db, ws(), ACTOR, input(), { now: NOW });
    expect(countActive(db, ws())).toBe(101);
  });
  it('이용권이 끝나면 새로 만들 수 없지만 기존 청구서는 그대로다', async () => {
    setPlan(db, ws(), 'pro', NOW + DAY);
    for (let i = 0; i < 7; i++) issue(db, a);
    await expectCode(() => issue(db, a, {}, NOW + 2 * DAY), 'limit_invoices');
    expect(listInvoices(db, ws()).total).toBe(7);
  });
});

describe('상태 흐름', () => {
  const f = { published: true, paid: false, reported: false, dueDate: '2027-03-10', taxOpen: false, viewed: false };
  it.each([
    [{ published: false }, 'draft'],
    [{}, 'sent'],
    [{ viewed: true }, 'viewed'],
    [{ viewed: true, taxOpen: true }, 'tax_requested'],
    [{ taxOpen: true, dueDate: '2027-03-09' }, 'overdue'],
    [{ reported: true, dueDate: '2027-03-01' }, 'payment_reported'],
    [{ paid: true, reported: true, dueDate: '2027-03-01' }, 'paid'],
  ])('%j → %s', (o, s) => expect(deriveStatus({ ...f, ...o }, '2027-03-10')).toBe(s));

  it('발송 → 열람 → 세금계산서 요청 → 입금 알림 → 입금완료', () => {
    const { id, token } = issue(db, a);
    expect(read(db, id).status).toBe('sent');
    recordView(db, id, '198.51.100.1', UA, NOW);
    expect(read(db, id).status).toBe('viewed');
    ask(token);
    expect(read(db, id).status).toBe('tax_requested');
    report(token);
    expect(read(db, id).status).toBe('payment_reported');
    markPaid(db, ws(), ACTOR, id, NOW);
    expect(read(db, id)).toMatchObject({ status: 'paid', paid_at: NOW });
    expect(getInvoiceDetail(db, ws(), id).reports[0]!.state).toBe('confirmed');
  });
  it('입금 알림을 반려하면 원래 상태로 돌아가고 다시 알릴 수 있다', () => {
    const { id, token } = issue(db, a);
    report(token);
    rejectReport(db, ws(), ACTOR, id, NOW);
    expect(read(db, id).status).toBe('sent');
    report(token);
    expect(read(db, id).status).toBe('payment_reported');
  });
  it('세금계산서를 발행 완료하면 요청 상태가 풀린다', async () => {
    const { id, token } = issue(db, a);
    ask(token);
    markTaxIssued(db, ws(), ACTOR, id, NOW);
    expect(read(db, id).status).toBe('sent');
    await expectCode(() => markTaxIssued(db, ws(), ACTOR, id, NOW), 'invalid_state');
  });
  it('입금완료를 되돌릴 수 있다', () => {
    const { id } = issue(db, a);
    markPaid(db, ws(), ACTOR, id, NOW);
    reopenInvoice(db, ws(), ACTOR, id, NOW);
    expect(read(db, id)).toMatchObject({ status: 'sent', paid_at: null });
  });
});

describe('발행한 뒤의 변경', () => {
  const report = { payerName: '박서연', paidAt: '2027-03-10T11:00', amount: 1_100_000 };
  const taxReq = { bizNo: BIZ_NO, company: '오름커머스', email: 'tax@example.com' };
  const openRequests = (id: string) => getInvoiceDetail(db, ws(), id).taxRequests.filter((r) => r.issued_at === null);
  it('거래처가 바뀌면 이전 거래처의 링크와 발행 요청이 닫힌다', async () => {
    const { id, token } = issue(db, a);
    requestTaxInvoice(db, token, taxReq, '', NOW);
    expect(updateInvoice(db, ws(), ACTOR, id, input({ memo: '수정' }), { now: NOW })).toBe(false);
    expect(getPortal(db, token).openTaxRequest).toBe(true);
    expect(updateInvoice(db, ws(), ACTOR, id, input({ clientName: '다른 회사' }), { now: NOW })).toBe(true);
    await expectCode(() => getPortal(db, token), 'link_invalid');
    expect(getPortal(db, tokenOf(db, a, id))).toMatchObject({ openTaxRequest: false, invoice: { client_name: '다른 회사' } });
  });
  it('작성중에는 거래처를 바꿔도 링크를 교체하지 않는다', () => {
    const id = createInvoice(db, ws(), ACTOR, input(), { now: NOW });
    expect(updateInvoice(db, ws(), ACTOR, id, input({ clientName: '다른 회사' }), { now: NOW })).toBe(false);
  });
  it('세금계산서를 발행했으면 거래처·금액·세금 방식은 못 바꾸고 메모와 마감일은 바꾼다', async () => {
    const { id, token } = issue(db, a);
    requestTaxInvoice(db, token, taxReq, '', NOW);
    markTaxIssued(db, ws(), ACTOR, id, NOW);
    for (const o of [{ clientName: '다른 회사' }, { taxMode: 'withholding' }, { taxInvoice: false }, { items: [{ name: '디자인', quantity: '2', unitPrice: '1' }] }]) {
      await expectCode(() => updateInvoice(db, ws(), ACTOR, id, input(o), { now: NOW }), 'tax_issued_locked');
    }
    updateInvoice(db, ws(), ACTOR, id, input({ memo: '메모', dueDate: '2027-03-25' }), { now: NOW });
    expect(read(db, id)).toMatchObject({ memo: '메모', due_date: '2027-03-25' });
  });
  it('마감일을 청구일보다 앞으로 옮길 수 없지만, 지난 마감일은 그대로 두고 고칠 수 있다', async () => {
    const { id } = issue(db, a);
    await expectCode(() => updateInvoice(db, ws(), ACTOR, id, input({ dueDate: '2027-03-09' }), { now: NOW }), 'date_invalid');
    updateInvoice(db, ws(), ACTOR, id, input({ memo: '늦음' }), { now: NOW + 30 * DAY });
    expect(read(db, id).status).toBe('overdue');
  });
  it('보고 있던 입금 알림이 바뀌었으면 처리하지 않는다', async () => {
    const { id, token } = issue(db, a);
    const pending = () => getInvoiceDetail(db, ws(), id).reports.find((r) => r.state === 'pending')!.id;
    reportPayment(db, token, report, '', NOW);
    const old = pending();
    rejectReport(db, ws(), ACTOR, id, NOW, old);
    reportPayment(db, token, { ...report, payerName: '다른 이름' }, '', NOW);
    await expectCode(() => markPaid(db, ws(), ACTOR, id, NOW, old), 'invalid_state');
    await expectCode(() => markPaid(db, ws(), ACTOR, id, NOW, ''), 'invalid_state');
    await expectCode(() => rejectReport(db, ws(), ACTOR, id, NOW, old), 'invalid_state');
    markPaid(db, ws(), ACTOR, id, NOW, pending());
    expect(read(db, id).status).toBe('paid');
  });
  it('보고 있던 발행 요청이 바뀌었으면 처리하지 않는다', async () => {
    const { id, token } = issue(db, a);
    requestTaxInvoice(db, token, taxReq, '', NOW);
    await expectCode(() => markTaxIssued(db, ws(), ACTOR, id, NOW, 'old'), 'invalid_state');
    const seen = taxRef(read(db, id), openRequests(id)[0]!);
    updateInvoice(db, ws(), ACTOR, id, input({ items: [{ name: '디자인', quantity: '2', unitPrice: '1000000' }] }), { now: NOW });
    await expectCode(() => markTaxIssued(db, ws(), ACTOR, id, NOW, seen), 'invalid_state');
    markTaxIssued(db, ws(), ACTOR, id, NOW, taxRef(read(db, id), openRequests(id)[0]!));
    expect(openRequests(id)).toHaveLength(0);
  });
  it('입금완료를 취소하면 거래처의 입금 알림도 확인 전으로 돌아간다', () => {
    const { id, token } = issue(db, a);
    reportPayment(db, token, report, '', NOW);
    markPaid(db, ws(), ACTOR, id, NOW);
    reopenInvoice(db, ws(), ACTOR, id, NOW + 30 * DAY);
    expect(read(db, id).status).toBe('payment_reported');
  });
});

describe('연체 판정', () => {
  it('마감일 다음 날(한국 시각)부터 연체이고, 여러 번 돌려도 같다', () => {
    const { id } = issue(db, a);
    expect(markOverdue(db, Date.UTC(2027, 2, 20, 14, 59))).toBe(0);
    expect(markOverdue(db, Date.UTC(2027, 2, 20, 15, 0))).toBe(1);
    expect(read(db, id).status).toBe('overdue');
    expect(markOverdue(db, Date.UTC(2027, 2, 20, 15, 1))).toBe(0);
  });
  it('작성중, 입금확인 대기, 입금완료, 삭제한 청구서는 바꾸지 않는다', () => {
    createInvoice(db, ws(), ACTOR, input(), { now: NOW });
    const [r, p, x] = [issue(db, a), issue(db, a), issue(db, a)];
    report(r.token);
    markPaid(db, ws(), ACTOR, p.id, NOW);
    deleteInvoice(db, ws(), ACTOR, x.id, NOW);
    expect(markOverdue(db, NOW + 30 * DAY)).toBe(0);
  });
  it('마감일을 미루면 연체가 풀린다', () => {
    const { id } = issue(db, a);
    markOverdue(db, NOW + 15 * DAY);
    updateInvoice(db, ws(), ACTOR, id, input({ dueDate: '2027-04-30' }), { now: NOW + 15 * DAY });
    expect(read(db, id).status).toBe('sent');
  });
  it('반려된 입금 알림은 마감일이 지났으면 연체로 돌아간다', () => {
    const { id, token } = issue(db, a);
    report(token);
    rejectReport(db, ws(), ACTOR, id, NOW + 15 * DAY);
    expect(read(db, id).status).toBe('overdue');
  });
});

describe('거래처 포털', () => {
  it('작성중, 삭제, 위조, 교체된 링크는 모두 같은 오류다', async () => {
    const draft = createInvoice(db, ws(), ACTOR, input(), { now: NOW });
    await expectCode(() => getPortal(db, tokenOf(db, a, draft)), 'link_invalid');
    const { id, token } = issue(db, a);
    expect(getPortal(db, token).invoice.id).toBe(id);
    await expectCode(() => getPortal(db, `${token.slice(0, -2)}xx`), 'link_invalid');
    await expectCode(() => getPortal(db, id), 'link_invalid');
    reissueLink(db, ws(), ACTOR, id);
    await expectCode(() => getPortal(db, token), 'link_invalid');
    const fresh = tokenOf(db, a, id);
    deleteInvoice(db, ws(), ACTOR, id, NOW);
    await expectCode(() => getPortal(db, fresh), 'link_invalid');
  });
  it('다른 청구서의 서명을 붙여도 열리지 않는다', async () => {
    const [x, y] = [issue(db, a), issue(db, a)];
    await expectCode(() => getPortal(db, `${x.id}.${y.token.split('.')[1]}`), 'link_invalid');
  });
  it('열람 시각, 횟수, IP를 남긴다', () => {
    const { id } = issue(db, a);
    recordView(db, id, '198.51.100.1', UA, NOW + 1000);
    recordView(db, id, '198.51.100.2', UA, NOW + 5000);
    expect(read(db, id)).toMatchObject({ view_count: 2, first_viewed_at: NOW + 1000, last_viewed_at: NOW + 5000 });
    expect(getInvoiceDetail(db, ws(), id).views.map((v) => v.ip)).toEqual(['198.51.100.2', '198.51.100.1']);
  });
  it('메신저 미리보기는 열람이 아니다', () => {
    const { id } = issue(db, a);
    recordView(db, id, '1.1.1.1', 'facebookexternalhit/1.1; kakaotalk-scrap/1.0; +https://devtalk.kakao.com/', NOW);
    expect(read(db, id)).toMatchObject({ view_count: 0, status: 'sent' });
    expect(isPreviewBot('Mozilla/5.0 (iPhone) KAKAOTALK 11.0.0')).toBe(false);
  });
  it('같은 입금을 두 번 알릴 수 없고, 입금완료 뒤에도 알릴 수 없다', async () => {
    const { id, token } = issue(db, a);
    report(token);
    await expectCode(() => report(token), 'already_reported');
    markPaid(db, ws(), ACTOR, id, NOW);
    await expectCode(() => report(token), 'invalid_state');
  });
  it('보던 금액이 바뀌었으면 다시 확인하게 한다', async () => {
    const { id, token } = issue(db, a);
    updateInvoice(db, ws(), ACTOR, id, input({ taxMode: 'vat_included' }), { now: NOW });
    await expectCode(() => report(token), 'invoice_changed');
  });
  it.each(['2027-03-12T10:00', '2025-01-01T10:00', '2027-03-10', 'x', '2027-03-10T25:00'])('입금일시 %s를 거부한다', (paidAt) => expectCode(() => report(issue(db, a).token, { paidAt }), 'date_invalid'));
  it('세금계산서 요청은 사업자번호를 확인하고 한 번만 받는다', async () => {
    const { token } = issue(db, a);
    await expectCode(() => ask(token, { bizNo: '111-11-11111' }), 'biz_no_invalid');
    ask(token);
    await expectCode(() => ask(token), 'already_requested');
  });
  it('발행 대상이 아니면 요청할 수 없다', () => expectCode(() => ask(issue(db, a, { taxInvoice: false }).token), 'invalid_state'));
  it('입금완료 뒤에도 세금계산서를 요청할 수 있고 상태는 입금완료다', () => {
    const { id, token } = issue(db, a);
    markPaid(db, ws(), ACTOR, id, NOW);
    ask(token);
    expect(read(db, id).status).toBe('paid');
  });
  it('입금 알림이 있거나 입금완료면 청구서를 고칠 수 없다', async () => {
    const { id, token } = issue(db, a);
    report(token);
    await expectCode(() => updateInvoice(db, ws(), ACTOR, id, input(), { now: NOW }), 'invalid_state');
    markPaid(db, ws(), ACTOR, id, NOW);
    await expectCode(() => updateInvoice(db, ws(), ACTOR, id, input(), { now: NOW }), 'invalid_state');
    await expectCode(() => deleteInvoice(db, ws(), ACTOR, id, NOW), 'invalid_state');
  });
});

describe('테넌트 격리', () => {
  it('다른 사업장의 청구서를 읽거나 바꿀 수 없다', async () => {
    const b = (await makeTenant(db)).workspace.id;
    const { id, token } = issue(db, a);
    report(token);
    for (const fn of [
      () => getInvoice(db, b, id),
      () => getInvoiceDetail(db, b, id),
      () => updateInvoice(db, b, ACTOR, id, input(), { now: NOW }),
      () => publishInvoice(db, b, ACTOR, id, NOW),
      () => reissueLink(db, b, ACTOR, id),
      () => markPaid(db, b, ACTOR, id, NOW),
      () => reopenInvoice(db, b, ACTOR, id, NOW),
      () => rejectReport(db, b, ACTOR, id, NOW),
      () => markTaxIssued(db, b, ACTOR, id, NOW),
      () => deleteInvoice(db, b, ACTOR, id, NOW),
    ])
      await expectCode(fn, 'not_found');
    expect(read(db, id).status).toBe('payment_reported');
  });
  it('목록, 요약, 활성 건수, CSV에 섞이지 않는다', async () => {
    const b = await makeTenant(db, { tier: 'pro' });
    issue(db, a, { clientName: '비밀거래처' });
    expect(listInvoices(db, b.workspace.id).total).toBe(0);
    expect(getSummary(db, b.workspace.id, NOW).unpaid).toBe(0);
    expect(countActive(db, b.workspace.id)).toBe(0);
    expect(exportCsv(db, b.workspace, {}, NOW)).not.toContain('비밀거래처');
    expect(listInvoices(db, b.workspace.id, { q: '비밀' }).total).toBe(0);
  });
  it('파일도 섞이지 않는다', async () => {
    setPlan(db, ws(), 'pro');
    uploadFile(db, context(db, a.user.id), ACTOR, 'bankbook', { name: '통장.pdf', bytes: PDF });
    const b = await makeTenant(db, { tier: 'pro' });
    expect(loadFile(db, b.workspace.id, 'bankbook')).toBeNull();
    await expectCode(() => loadPortalFile(db, issue(db, b).token, 'bankbook'), 'not_found');
  });
});

describe('요약과 검색', () => {
  it('이번 달 청구, 입금, 미수금, 연체, 세액을 더한다', () => {
    issue(db, a);
    issue(db, a, { taxMode: 'withholding' });
    const paid = issue(db, a, { taxMode: 'vat_included' });
    markPaid(db, ws(), ACTOR, paid.id, NOW);
    issue(db, a, { dueDate: '2027-02-10' }, NOW - 35 * DAY);
    createInvoice(db, ws(), ACTOR, input(), { now: NOW });
    markOverdue(db, NOW);
    expect(getSummary(db, ws(), NOW)).toEqual({ billed: 3_067_000, collected: 1_000_000, unpaid: 3_167_000, overdueCount: 1, overdueAmount: 1_100_000, vat: 100_000 + 90_909, withholding: 33_000 });
  });
  it('상태, 기간, 거래처명으로 찾고 와일드카드는 글자로 다룬다', () => {
    issue(db, a, { clientName: '100%기획' });
    issue(db, a, { clientName: '다온', dueDate: '2027-02-20' }, NOW - 30 * DAY);
    expect(listInvoices(db, ws(), { q: '%' }).total).toBe(1);
    expect(listInvoices(db, ws(), { from: '2027-03-01' }).total).toBe(1);
    expect(listInvoices(db, ws(), { to: '2027-02-28' }).rows[0]!.client_name).toBe('다온');
    expect(listInvoices(db, ws(), { status: 'paid' }).total).toBe(0);
    expect(listInvoices(db, ws(), { status: 'unpaid' }).total).toBe(2);
    expect(listInvoices(db, ws(), {}, { limit: 1, offset: 1 }).rows).toHaveLength(1);
  });
});

describe('이용 가이드 체크리스트', () => {
  it('발행, 열람, 입금 순서로 완료되고 다른 사업장의 청구서는 세지 않는다', async () => {
    issue(db, await makeTenant(db));
    expect(getProgress(db, ws())).toEqual({ published: false, viewed: false, paid: false, latestId: null });
    createInvoice(db, ws(), ACTOR, input(), { now: NOW });
    expect(getProgress(db, ws()).published).toBe(false);
    const { id } = issue(db, a);
    expect(getProgress(db, ws())).toEqual({ published: true, viewed: false, paid: false, latestId: id });
    recordView(db, id, '198.51.100.1', UA, NOW);
    expect(getProgress(db, ws())).toMatchObject({ viewed: true, paid: false });
    markPaid(db, ws(), ACTOR, id, NOW);
    expect(getProgress(db, ws())).toMatchObject({ viewed: true, paid: true });
  });
  it('아직 입금되지 않은 청구서로 안내하고, 지운 청구서로는 보내지 않는다', () => {
    const { id: first } = issue(db, a);
    const { id: second } = issue(db, a);
    markPaid(db, ws(), ACTOR, second, NOW);
    expect(getProgress(db, ws()).latestId).toBe(first);
    deleteInvoice(db, ws(), ACTOR, first, NOW);
    expect(getProgress(db, ws()).latestId).toBe(second);
  });
});

describe('세무사 CSV', () => {
  it('Pro부터 쓸 수 있다', () => expectCode(() => exportCsv(db, a.workspace, {}, NOW), 'plan_required'));
  it('BOM, 금액, 발행 정보가 들어가고 작성중은 빠진다', () => {
    setPlan(db, ws(), 'pro');
    const { id, token } = issue(db, a);
    ask(token);
    markTaxIssued(db, ws(), ACTOR, id, NOW);
    createInvoice(db, ws(), ACTOR, input({ clientName: '작성중거래처' }), { now: NOW });
    const csv = exportCsv(db, context(db, a.user.id).workspace, {}, NOW);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('SM-0001,2027-03-10,2027-03-20,,청구발송,오름커머스,박서연,123-45-67891,오름,tax@example.com,부가세 10% 별도,1000000,100000,0,1100000,발행완료,2027-03-10');
    expect(csv).not.toContain('작성중거래처');
  });
});

describe('사업장 설정과 파일', () => {
  const settings = { name: '새 상호', bizNo: BIZ_NO, ceoName: '홍', contact: '', bankName: '신한', bankAccount: '110-123', bankHolder: '홍', portalMessage: '안내' };
  it('대표만 바꿀 수 있고, 안내 문구는 Business에서만 저장된다', async () => {
    updateSettings(db, a, ACTOR, settings);
    expect(context(db, a.user.id).workspace).toMatchObject({ name: '새 상호', bank_name: '신한', portal_message: '' });
    setPlan(db, ws(), 'business');
    updateSettings(db, context(db, a.user.id), ACTOR, settings);
    expect(context(db, a.user.id).workspace.portal_message).toBe('안내');
    await expectCode(() => updateSettings(db, { ...a, user: { ...a.user, role: 'member' } }, ACTOR, settings), 'owner_only');
    await expectCode(() => updateSettings(db, a, ACTOR, { ...settings, bankAccount: '<b>1</b>' }), 'invalid_input');
  });
  it('계좌번호에는 숫자가 있어야 하고, 입금을 기다리는 동안에는 계좌를 비울 수 없다', async () => {
    await expectCode(() => updateSettings(db, a, ACTOR, { ...settings, bankAccount: '---' }), 'invalid_input');
    const { id } = issue(db, a);
    await expectCode(() => updateSettings(db, a, ACTOR, { ...settings, bankHolder: '' }), 'bank_in_use');
    markPaid(db, ws(), ACTOR, id, NOW);
    updateSettings(db, a, ACTOR, { ...settings, bankAccount: '' });
    await expectCode(() => reopenInvoice(db, ws(), ACTOR, id, NOW), 'bank_required');
  });
  it('첨부는 Pro, 로고는 Business부터다', async () => {
    await expectCode(() => uploadFile(db, a, ACTOR, 'bankbook', { name: 'a.pdf', bytes: PDF }), 'plan_required');
    setPlan(db, ws(), 'pro');
    await expectCode(() => uploadFile(db, context(db, a.user.id), ACTOR, 'logo', { name: 'a.png', bytes: PNG }), 'plan_required');
  });
  it('내용으로 형식을 확인하고, 파일명에서 경로를 뗀다', async () => {
    setPlan(db, ws(), 'business');
    const ctx = context(db, a.user.id);
    await expectCode(() => uploadFile(db, ctx, ACTOR, 'bankbook', { name: 'x.pdf', bytes: Buffer.from('<script>') }), 'file_invalid');
    await expectCode(() => uploadFile(db, ctx, ACTOR, 'logo', { name: 'x.png', bytes: PDF }), 'file_invalid');
    await expectCode(() => uploadFile(db, ctx, ACTOR, 'bankbook', { name: 'x.pdf', bytes: Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]) }), 'file_too_large');
    uploadFile(db, ctx, ACTOR, 'bankbook', { name: '../../etc/통장.pdf', bytes: PDF });
    expect(loadFile(db, ws(), 'bankbook')!.row.filename).toBe('통장.pdf');
  });
  it('거래처는 Pro 이상일 때만 내려받는다', async () => {
    setPlan(db, ws(), 'pro');
    uploadFile(db, context(db, a.user.id), ACTOR, 'bankbook', { name: '통장.pdf', bytes: PDF });
    const { token } = issue(db, a);
    expect(loadPortalFile(db, token, 'bankbook').bytes.equals(PDF)).toBe(true);
    expect(getPortal(db, token).files.bankbook).toBeTruthy();
    setPlan(db, ws(), 'pro', Date.now() - 1);
    await expectCode(() => loadPortalFile(db, token, 'bankbook'), 'not_found');
    expect(getPortal(db, token).files).toEqual({});
  });
  it('교체하거나 삭제하면 옛 파일이 사라진다', () => {
    setPlan(db, ws(), 'pro');
    const ctx = context(db, a.user.id);
    uploadFile(db, ctx, ACTOR, 'bankbook', { name: '1.pdf', bytes: PDF });
    uploadFile(db, ctx, ACTOR, 'bankbook', { name: '2.png', bytes: PNG });
    expect(loadFile(db, ws(), 'bankbook')!.row).toMatchObject({ filename: '2.png', mime: 'image/png' });
    removeFile(db, ctx, 'bankbook');
    expect(loadFile(db, ws(), 'bankbook')).toBeNull();
  });
  it.each(['../../x', 'aaaaaaaaaa/../../x', '/etc/passwd', 'aaaaaaaaaa\\..\\x'])('저장 경로 %s를 거부한다', (key) => expect(() => saveFile(key, PDF)).toThrow('Invalid storage key'));
});
