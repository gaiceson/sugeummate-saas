import { recomputePlan } from '../src/lib/billing/service';
import { PRICES } from '../src/lib/plans';
import { getDb } from '../src/lib/db';
import { addDays, kstDate, kstDateTime } from '../src/lib/dates';
import { isPlaceholder } from '../src/lib/env';
import { getWorkspace, signup } from '../src/lib/services/auth';
import { createInvoice, markOverdue, markPaid, portalPath, getInvoice, type InvoiceInput } from '../src/lib/services/invoices';
import { recordView, reportPayment, requestTaxInvoice } from '../src/lib/services/portal';

try {
  process.loadEnvFile('.env');
} catch {
  /* no .env file: rely on the real environment */
}

const DAY = 86_400_000;
const now = Date.now();
const db = getDb();
const email = (process.env.SEED_EMAIL || 'demo@example.com').trim().toLowerCase();
const password = process.env.SEED_PASSWORD ?? '';

async function main(): Promise<void> {
  if (password.length < 8 || isPlaceholder(password)) throw new Error('SEED_PASSWORD를 8자 이상으로 설정하세요.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    console.log(`이미 있는 계정입니다: ${email}. 아무것도 바꾸지 않았습니다.`);
    return;
  }
  const { workspaceId } = await signup(db, { email, password, name: '김수금', workspaceName: '한결디자인' }, { force: true });
  try {
    fill(workspaceId);
  } catch (e) {
    // A half-made demo would make the next run stop at "account exists".
    db.prepare('DELETE FROM workspaces WHERE id = ?').run(workspaceId);
    throw e;
  }
}

function fill(workspaceId: string): void {
  db.prepare(`UPDATE workspaces SET biz_no = '123-45-67891', ceo_name = '김수금', contact = '02-0000-0000', bank_name = '국민은행', bank_account = '000000-00-000000', bank_holder = '한결디자인(김수금)' WHERE id = ?`).run(workspaceId);
  // 데모용 Pro 이용권. Recorded as an order so that later real payments extend it the normal way.
  db.prepare(`INSERT INTO billing_payments (payment_id, workspace_id, tier, amount, status, source, created_at, granted_at) VALUES (?, ?, 'pro', ?, 'paid', 'seed', ?, ?)`).run(`sugeum_${workspaceId}_pro_${now}`, workspaceId, PRICES.pro, now, now);
  recomputePlan(db, workspaceId);

  const actor = { label: email, ip: '' };
  const make = (daysAgo: number, dueIn: number, input: Partial<InvoiceInput>, publish = true) => {
    const at = now - daysAgo * DAY;
    const base: InvoiceInput = { clientName: '', contactName: '', contactEmail: '', contactPhone: '', taxMode: 'vat_extra', taxInvoice: true, dueDate: addDays(kstDate(at), dueIn), memo: '', items: [] };
    const id = createInvoice(db, workspaceId, actor, { ...base, ...input }, { publish, now: at });
    return { id, at, token: portalPath(db, getInvoice(db, workspaceId, id)).slice(3) };
  };
  const view = (inv: { id: string }, at: number) => recordView(db, inv.id, '203.0.113.10', 'Mozilla/5.0 (Windows NT 10.0) Chrome', at);

  const paid = make(20, 10, { clientName: '한빛스튜디오', contactName: '이도윤 실장', items: [{ name: '브랜드 로고 디자인', quantity: '1', unitPrice: '3000000' }] });
  view(paid, paid.at + DAY);
  markPaid(db, workspaceId, actor, paid.id, paid.at + 5 * DAY);

  const reported = make(8, 14, { clientName: '오름커머스', contactName: '박서연 대리', items: [{ name: '상세페이지 제작', quantity: '3', unitPrice: '500000' }] });
  view(reported, reported.at + DAY);
  reportPayment(db, reported.token, { payerName: '오름커머스', paidAt: kstDateTime(now - DAY).replace(' ', 'T'), amount: getInvoice(db, workspaceId, reported.id).total_amount }, '203.0.113.10', now - DAY / 2);

  const tax = make(5, 15, { clientName: '다온기획', contactName: '최하준 팀장', taxMode: 'vat_included', items: [{ name: '홍보 영상 편집', quantity: '1', unitPrice: '1650000' }] });
  view(tax, tax.at + DAY);
  requestTaxInvoice(db, tax.token, { bizNo: '123-45-67891', company: '다온기획', email: 'tax@example.com' }, '203.0.113.10', tax.at + 2 * DAY);

  const late = make(25, 14, { clientName: '서린물산', contactName: '정민재 과장', items: [{ name: '카탈로그 디자인', quantity: '24', unitPrice: '85000' }, { name: '인쇄 감리', quantity: '1', unitPrice: '200000' }] });
  view(late, late.at + 2 * DAY);

  make(2, 12, { clientName: '바른교육', contactName: '윤지우', taxMode: 'withholding', taxInvoice: false, items: [{ name: '디자인 특강 (시간)', quantity: '4', unitPrice: '250000' }], memo: '특강 자료는 이메일로 보내드렸습니다.' });
  make(0, 14, { clientName: '새봄카페', items: [{ name: '메뉴판 디자인', quantity: '1', unitPrice: '450000' }] }, false);

  markOverdue(db, now, workspaceId);
  console.log(`데모 사업장 "${getWorkspace(db, workspaceId)!.name}"과 청구서 6건을 만들었습니다. 로그인: ${email}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
