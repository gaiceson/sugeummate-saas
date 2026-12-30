import { expect, test, type Browser, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { createHmac, randomInt } from 'node:crypto';

const PDF = { name: '통장사본.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n%e2e') };
const ip = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

/** Signs up a workspace of its own, from an address of its own (as Cloudflare would report it). */
async function start(page: Page, opts: { bank?: boolean } = {}): Promise<void> {
  await page.setExtraHTTPHeaders({ 'CF-Connecting-IP': ip() });
  await page.goto('/signup');
  await page.getByLabel('상호명').fill('한결디자인');
  await page.getByLabel('이름', { exact: true }).fill('김수금');
  await page.getByLabel('이메일').fill(`e2e-${Date.now()}-${randomInt(1e9)}@example.com`);
  await page.getByLabel('비밀번호').fill('e2e-password');
  await page.getByRole('button', { name: '가입하고 시작하기' }).click();
  await expect(page.getByRole('heading', { name: '수금 현황' })).toBeVisible();
  if (opts.bank === false) return;
  await page.goto('/dashboard/settings');
  await addBank(page);
}

async function addBank(page: Page): Promise<void> {
  await page.getByLabel('은행').fill('국민은행');
  await page.getByLabel('계좌번호').fill('123456-78-901234');
  await page.getByLabel('예금주').fill('김수금');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.getByTestId('flash-ok')).toBeVisible();
}

async function createInvoice(page: Page, client = '오름커머스', opts: { mode?: string } = {}): Promise<string> {
  await page.goto('/dashboard/invoices/new');
  await page.getByLabel('거래처명').fill(client);
  await page.getByLabel('품목명').fill('로고 디자인');
  await page.getByLabel('단가(원)').fill('1000000');
  if (opts.mode) await page.getByText(opts.mode).click();
  await page.getByRole('button', { name: '저장하고 링크 만들기' }).click();
  await expect(page.getByTestId('flash-ok')).toContainText('발행했습니다');
  return page.getByTestId('portal-link').inputValue();
}

async function buy(page: Page, plan: 'Pro' | 'Business'): Promise<void> {
  await page.getByRole('radio', { name: plan }).check();
  await page.getByTestId('pay').click();
}

/** The client: another browser without the seller's cookies. */
async function openAsClient(browser: Browser, link: string, address = ip()): Promise<Page> {
  const page = await (await browser.newContext({ extraHTTPHeaders: { 'CF-Connecting-IP': address }, permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
  await page.goto(link);
  return page;
}

for (const [path, title] of [['/terms', '이용약관'], ['/privacy', '개인정보처리방침'], ['/refund', '환불규정']] as const) {
  test(`${path}는 로그인 없이 200이고 사업자 정보가 있다`, async ({ page }) => {
    expect((await page.goto(path))!.status()).toBe(200);
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
    await expect(page.getByRole('contentinfo')).toContainText('2019-서울구로-2074');
    await expect(page.getByRole('contentinfo')).toContainText('253-46-00451');
  });
}

test('첫 화면은 한국어이고, 헤더 버튼 글자가 보이며, 영어로 바꿀 수 있다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  const button = page.locator('.nav a.btn');
  await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(button).toHaveCSS('background-color', 'rgb(15, 118, 110)');
  await page.getByRole('link', { name: 'EN' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('until it is paid');
});

test('로그인하지 않으면 대시보드에 들어갈 수 없고, 틀린 비밀번호는 거부된다', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'CF-Connecting-IP': ip() });
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('이메일').fill('nobody@example.com');
  await page.getByLabel('비밀번호').fill('wrong-password');
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.getByTestId('flash-error')).toContainText('이메일 또는 비밀번호');
});

test('세금 계산 방식을 바꾸면 입금액이 바로 바뀐다', async ({ page }) => {
  await start(page);
  await page.goto('/dashboard/invoices/new');
  await page.getByLabel('단가(원)').fill('1000000');
  await expect(page.getByTestId('sum-total')).toHaveText('1,100,000원');
  await page.getByText('부가세 포함').click();
  await expect(page.getByTestId('sum-supply')).toHaveText('909,091원');
  await page.getByText('프리랜서 3.3% 공제').click();
  await expect(page.getByTestId('sum-total')).toHaveText('967,000원');
  await expect(page.getByLabel('세금계산서 발행 대상')).toBeDisabled();
});

test('계좌가 없으면 저장 버튼 옆에서 안내하고, 등록하고 돌아오면 쓰던 내용으로 발행할 수 있다', async ({ page }) => {
  await start(page, { bank: false });
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto('/dashboard/invoices/new');
  await page.getByLabel('거래처명').fill('오름커머스');
  await page.getByLabel('품목명').fill('로고');
  await page.getByLabel('단가(원)').fill('50000');
  const publish = page.getByRole('button', { name: '저장하고 링크 만들기' });
  await expect(publish).toBeDisabled();
  await page.getByRole('button', { name: '작성중으로 저장' }).scrollIntoViewIfNeeded();
  const notice = page.getByTestId('bank-notice');
  await expect(notice).toHaveCount(1);
  await expect(notice).toBeInViewport({ ratio: 1 });

  const [settings] = await Promise.all([page.waitForEvent('popup'), notice.getByRole('link', { name: '계좌 등록하기' }).click()]);
  await addBank(settings);
  await settings.close();
  // Headless tabs are always "visible", so coming back is announced by hand.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(publish).toBeEnabled();
  await expect(page.getByTestId('bank-notice')).toHaveCount(0);
  await expect(page.getByLabel('거래처명')).toHaveValue('오름커머스');
  await publish.click();
  await expect(page.getByTestId('flash-ok')).toContainText('발행했습니다');
});

test('계좌가 없어도 작성중으로 저장할 수 있고, 수정 화면의 오류는 저장 버튼 옆에도 나온다', async ({ page }) => {
  await start(page, { bank: false });
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto('/dashboard/invoices/new');
  await page.getByLabel('거래처명').fill('오름커머스');
  await page.getByLabel('품목명').fill('로고');
  await page.getByLabel('단가(원)').fill('50000');
  const draft = page.getByRole('button', { name: '작성중으로 저장' });
  await draft.click();
  await expect(page.getByTestId('flash-ok')).toContainText('작성중으로 저장');

  await page.getByRole('link', { name: '수정' }).click();
  await expect(page.getByRole('button', { name: '저장하고 링크 만들기' })).toBeDisabled();
  await expect(page.locator('form').getByTestId('bank-notice')).toBeVisible();
  await page.getByLabel('단가(원)').fill('0');
  await draft.click();
  await expect(page.getByTestId('form-error')).toBeInViewport({ ratio: 1 });
  // At the top of the form and by the buttons.
  await expect(page.getByTestId('flash-error')).toHaveCount(2);
  await expect(page.getByLabel('단가(원)')).toHaveValue('0');
});

test('거래처가 열람하고 입금을 알리면 판매자가 확인해 입금완료로 끝난다', async ({ page, browser }) => {
  await start(page);
  const link = await createInvoice(page);
  await expect(page.getByTestId('status')).toHaveText('청구발송');

  const client = await openAsClient(browser, link, '198.51.100.77');
  await expect(client.getByTestId('portal-total')).toHaveText('1,100,000원');
  await client.getByRole('button', { name: '계좌번호 복사' }).click();
  await expect(client.getByText('복사했습니다')).toBeVisible();
  expect(await client.evaluate(() => navigator.clipboard.readText())).toBe('123456-78-901234');

  await page.reload();
  await expect(page.getByTestId('status')).toHaveText('열람됨');
  await expect(page.getByTestId('view-count')).toHaveText('1');
  await expect(page.getByTestId('views')).toContainText('198.51.100.77');

  await client.getByLabel('입금자명').fill('오름커머스(주)');
  await client.getByRole('button', { name: '입금 완료 알리기' }).click();
  await expect(client.getByTestId('pay-section')).toContainText('입금 알림을 보냈습니다');

  await page.reload();
  await expect(page.getByTestId('status')).toHaveText('입금확인 대기');
  await expect(page.getByTestId('payment-report')).toContainText('오름커머스(주)');
  await page.getByRole('button', { name: '입금 확인' }).click();
  await expect(page.getByTestId('status')).toHaveText('입금완료');
  await client.reload();
  await expect(client.getByTestId('portal-paid')).toBeVisible();
});

test('거래처가 세금계산서를 요청하고 판매자가 발행 완료로 표시한다', async ({ page, browser }) => {
  await start(page);
  const client = await openAsClient(browser, await createInvoice(page));
  const form = client.getByTestId('tax-section');
  await form.getByLabel('사업자등록번호').fill('111-11-11111');
  await form.getByLabel('발행 이메일').fill('tax@example.com');
  await form.getByRole('button', { name: '발행 요청하기' }).click();
  await expect(client.getByTestId('flash-error')).toContainText('사업자등록번호');
  await form.getByLabel('사업자등록번호').fill('123-45-67891');
  await form.getByLabel('발행 이메일').fill('tax@example.com');
  await form.getByRole('button', { name: '발행 요청하기' }).click();
  await expect(form).toContainText('발행을 요청했습니다');

  await page.reload();
  await expect(page.getByTestId('status')).toHaveText('세금계산서 요청');
  await expect(page.getByTestId('tax-request')).toContainText('123-45-67891');
  await page.getByRole('button', { name: '발행 완료로 표시' }).click();
  await expect(page.getByTestId('status')).toHaveText('열람됨');
});

test('독촉 문구에 거래처와 금액이 채워지고 톤을 바꿀 수 있다', async ({ page }) => {
  await start(page);
  const link = await createInvoice(page, '서린물산');
  const body = page.getByTestId('reminder-body');
  await expect(body).toContainText('서린물산');
  await page.getByRole('button', { name: '연체 2차 (단호)' }).click();
  await expect(body).toContainText('3영업일');
  await page.getByRole('button', { name: '문자' }).click();
  await expect(body).toContainText('1,100,000원');
  await expect(body).toContainText(link);
});

test('링크를 교체하면 예전 링크가 닫히고, 다른 사업장은 청구서를 볼 수 없다', async ({ page, browser }) => {
  await start(page);
  const link = await createInvoice(page);
  const detail = page.url();
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '새 링크로 교체' }).click();
  await expect(page.getByTestId('flash-ok')).toContainText('교체');
  const client = await openAsClient(browser, link);
  await expect(client.getByRole('heading')).toHaveText('열 수 없는 링크입니다');
  await start(client, { bank: false });
  // The skeleton goes out first, so the status is already 200: what matters is that nothing of the invoice is sent.
  const body = await (await client.goto(detail))!.text();
  await expect(client.getByRole('heading', { level: 1 })).toHaveText('페이지를 찾을 수 없습니다');
  for (const secret of ['오름커머스', 'SM-0001', link.split('/p/')[1]!]) expect(body).not.toContain(secret);
});

test('Free 한도에 도달하면 막히고, Pro 결제 후 CSV와 첨부를 쓸 수 있다', async ({ page, browser }) => {
  await start(page);
  let link = '';
  for (let i = 1; i <= 5; i++) link = await createInvoice(page, `거래처${i}`);
  await page.goto('/dashboard/invoices/new');
  await expect(page.getByTestId('limit-notice')).toBeVisible();

  await page.goto('/dashboard/billing');
  await buy(page, 'Pro');
  await expect(page.getByTestId('flash-ok')).toContainText('이용권이 적용');
  await expect(page.getByTestId('current-plan')).toHaveText('Pro');
  await expect(page.getByTestId('plan-badge')).toHaveText('Pro');
  await expect(page.getByTestId('pay')).toHaveText('Pro 29,000원 30일 연장하기');
  await expect(page.getByTestId('payments')).toContainText('결제완료');
  await createInvoice(page, '거래처6');

  await page.goto('/dashboard/settings');
  await page.getByTestId('file-bankbook').locator('input[type=file]').setInputFiles(PDF);
  await page.getByTestId('file-bankbook').getByRole('button', { name: '올리기' }).click();
  await expect(page.getByTestId('file-bankbook')).toContainText('통장사본.pdf');
  const client = await openAsClient(browser, link);
  const [download] = await Promise.all([client.waitForEvent('download'), client.getByRole('link', { name: '통장사본 내려받기' }).click()]);
  expect(download.suggestedFilename()).toBe('통장사본.pdf');

  const csv = await (await page.request.get('/api/export/invoices')).body();
  expect(csv.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect(csv.toString('utf8')).toContain('거래처6');
});

test('Business는 팀원을 초대할 수 있다', async ({ page, browser }) => {
  await start(page);
  await page.goto('/dashboard/team');
  await expect(page.getByTestId('team-locked')).toBeVisible();
  await page.goto('/dashboard/billing');
  await buy(page, 'Business');
  await expect(page.getByTestId('current-plan')).toHaveText('Business');
  await expect(page.getByRole('radio', { name: 'Pro' })).toBeDisabled();
  await expect(page.getByTestId('pay')).toHaveText(/^Business 49,000원/);
  await page.goto('/dashboard/team');
  await page.getByLabel('이메일').fill(`mate-${Date.now()}-${randomInt(1e9)}@example.com`);
  await page.getByRole('button', { name: '초대 링크 만들기' }).click();
  const mate = await openAsClient(browser, await page.getByTestId('invite-link').inputValue());
  await mate.getByLabel('이름', { exact: true }).fill('팀원');
  await mate.getByLabel('비밀번호').fill('mate-password');
  await mate.getByRole('button', { name: '팀에 참여하기' }).click();
  await expect(mate.getByTestId('workspace-name')).toHaveText('한결디자인');
  await mate.goto('/dashboard/billing');
  await expect(mate.getByText('결제는 대표 계정만')).toBeVisible();
  await expect(mate.getByTestId('plan-pro')).toBeVisible();
  await expect(mate.getByTestId('pay')).toHaveCount(0);
});

test('크론, 웹훅, 결제 API는 인증 없이 쓸 수 없다', async ({ request }) => {
  expect((await request.post('/api/cron/overdue-check')).status()).toBe(401);
  expect((await request.post('/api/cron/overdue-check', { headers: { Authorization: 'Bearer e2e-cron' } })).status()).toBe(200);
  expect((await request.post('/api/webhooks/portone', { data: { type: 'Transaction.Paid' } })).status()).toBe(401);
  expect((await request.post('/api/billing/portone/prepare', { data: { tier: 'pro' } })).status()).toBe(403);
  expect((await request.post('/api/billing/portone/prepare', { data: { tier: 'pro' }, headers: { 'Sec-Fetch-Site': 'same-origin' } })).status()).toBe(401);
  const [id, ts, body] = ['evt-e2e', String(Math.floor(Date.now() / 1000)), '{"type":"Transaction.Paid","data":{"paymentId":"unknown"}}'];
  const signature = createHmac('sha256', Buffer.from('ZTJlLXBsYWNlaG9sZGVyLXdlYmhvb2s=', 'base64')).update(`${id}.${ts}.${body}`).digest('base64');
  const res = await request.post('/api/webhooks/portone', { data: body, headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${signature}` } });
  expect(await res.json()).toEqual({ ok: true, outcome: 'ignored' });
});

test('좁은 화면에서도 가로로 넘치지 않는다', async ({ page, browser }) => {
  await start(page);
  const link = await createInvoice(page);
  const client = await openAsClient(browser, link);
  for (const [p, urls] of [[client, [link, '/', '/refund']], [page, ['/dashboard', '/dashboard/invoices/new', '/dashboard/billing', '/dashboard/settings', '/dashboard/guide', page.url()]]] as const) {
    await p.setViewportSize({ width: 375, height: 740 });
    for (const url of urls) {
      await p.goto(url);
      expect(await p.evaluate(() => document.documentElement.scrollWidth), url).toBeLessThanOrEqual(375);
      await expect(p.getByRole('link', { name: 'EN', exact: true }), url).toBeVisible();
    }
  }
});

test('언어를 바꿔도 검색 조건이 남는다', async ({ page }) => {
  await start(page, { bank: false });
  await page.goto('/dashboard?status=overdue&from=2026-12-01&ok=saved');
  await page.getByRole('link', { name: 'EN' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveURL(/\/dashboard\?status=overdue&from=2026-12-01$/);
});

test('한도를 넘는 금액을 입력해도 화면이 멈추지 않는다', async ({ page }) => {
  await start(page);
  await page.goto('/dashboard/invoices/new');
  await page.getByLabel('수량').fill('100000');
  await page.getByLabel('단가(원)').fill('99999999999');
  await expect(page.getByTestId('flash-error')).toContainText('1,000억 원');
  await page.getByLabel('단가(원)').fill('10');
  await expect(page.getByTestId('flash-error')).toHaveCount(0);
  await expect(page.getByTestId('sum-total')).toHaveText('1,100,000원');
});

test('모바일 결제에서 돌아오면 확인하는 동안 다시 결제할 수 없다', async ({ page }) => {
  await start(page, { bank: false });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/billing/portone/complete', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/dashboard/billing?paymentId=sugeum_unknown');
  await expect(page.getByTestId('flash-ok')).toBeVisible();
  await expect(page.getByTestId('pay')).toHaveCount(0);
  release();
  await expect(page.getByTestId('flash-error')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeEnabled();
});

test('발행한 청구서의 거래처를 바꾸면 이전 링크가 닫힌다', async ({ page, browser }) => {
  await start(page);
  const link = await createInvoice(page, '이전 거래처');
  await page.getByRole('link', { name: '수정' }).click();
  await page.getByLabel('거래처명').fill('새 거래처');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.getByTestId('flash-ok')).toContainText('이전 링크를 닫고');
  expect(await page.getByTestId('portal-link').inputValue()).not.toBe(link);
  const old = await openAsClient(browser, link);
  await expect(old.getByTestId('portal-total')).toHaveCount(0);
});

/** The consent page of the stand-in for Google and Kakao (scripts/e2e-oauth-mock.mjs). */
async function consent(page: Page, email: string, name = '이간편'): Promise<void> {
  await expect(page.getByRole('heading')).toContainText('mock');
  await page.getByLabel('email').fill(email);
  await page.getByLabel('name').fill(name);
  await page.getByRole('button', { name: 'agree' }).click();
}
const newEmail = () => `oauth-${Date.now()}-${randomInt(1e9)}@example.com`;

for (const button of ['Google로 계속하기', '카카오로 계속하기']) {
  test(`가입 화면에서 "${button}"로 바로 시작하고, 다시 로그인할 수 있다`, async ({ page }) => {
    const email = newEmail();
    await page.setExtraHTTPHeaders({ 'CF-Connecting-IP': ip() });
    await page.goto('/signup');
    await expect(page.getByText('또는 이메일로 계속하기')).toBeVisible();
    await page.getByRole('link', { name: button }).click();
    await consent(page, email);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByTestId('workspace-name')).toHaveText('이간편의 사업장');
    await page.getByRole('button', { name: '로그아웃' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByRole('link', { name: button }).click();
    await consent(page, email);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByTestId('workspace-name')).toHaveText('이간편의 사업장');
  });
}

test('간편 로그인을 취소하거나 이메일이 인증되지 않았으면 이유를 알려준다', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'CF-Connecting-IP': ip() });
  await page.goto('/login');
  await page.getByRole('link', { name: '카카오로 계속하기' }).click();
  await page.getByRole('button', { name: 'cancel' }).click();
  await expect(page.getByTestId('flash-error')).toContainText('완료하지 못했습니다');
  await page.getByRole('link', { name: 'Google로 계속하기' }).click();
  await page.getByLabel('unverified').check();
  await consent(page, newEmail());
  await expect(page.getByTestId('flash-error')).toContainText('이메일 인증이 끝나지 않은');
  await page.getByRole('link', { name: 'EN' }).click();
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toBeVisible();
});

test('초대 링크에서 간편 로그인으로 팀에 참여한다', async ({ page, browser }) => {
  await start(page, { bank: false });
  await page.goto('/dashboard/billing');
  await buy(page, 'Business');
  await expect(page.getByTestId('current-plan')).toHaveText('Business');
  await expect(page.getByRole('radio', { name: 'Pro' })).toBeDisabled();
  await expect(page.getByTestId('pay')).toHaveText(/^Business 49,000원/);
  await page.goto('/dashboard/team');
  const email = newEmail();
  await page.getByLabel('이메일').fill(email);
  await page.getByRole('button', { name: '초대 링크 만들기' }).click();
  const mate = await openAsClient(browser, await page.getByTestId('invite-link').inputValue());
  await mate.getByRole('link', { name: 'Google로 계속하기' }).click();
  await consent(mate, newEmail());
  await expect(mate.getByTestId('flash-error')).toContainText('초대받은 이메일과 다른');
  // Cancelling leads to the login page, from where trying again still accepts the invitation.
  await mate.getByRole('link', { name: '카카오로 계속하기' }).click();
  await mate.getByRole('button', { name: 'cancel' }).click();
  await expect(mate).toHaveURL(/\/login\?error=oauth_failed/);
  await mate.getByRole('link', { name: 'Google로 계속하기' }).click();
  await consent(mate, email);
  await expect(mate.getByTestId('workspace-name')).toHaveText('한결디자인');
});

test('이메일로 만든 계정은 비밀번호를 한 번 확인해야 간편 로그인에 연결된다', async ({ page }) => {
  const email = newEmail();
  const logout = async () => {
    await page.getByRole('button', { name: '로그아웃' }).click();
    await expect(page).toHaveURL(/\/login$/);
  };
  await page.setExtraHTTPHeaders({ 'CF-Connecting-IP': ip() });
  await page.goto('/signup');
  await page.getByLabel('상호명').fill('먼저 만든 사업장');
  await page.getByLabel('이름', { exact: true }).fill('김수금');
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill('e2e-password');
  await page.getByRole('button', { name: '가입하고 시작하기' }).click();
  await expect(page.getByTestId('workspace-name')).toHaveText('먼저 만든 사업장');
  await logout();

  await page.getByRole('link', { name: 'Google로 계속하기' }).click();
  await consent(page, email);
  await expect(page.getByRole('heading', { name: '기존 계정에 연결' })).toBeVisible();
  await expect(page.getByLabel('이메일')).toHaveValue(email);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/login/link');
  // A login started later in another tab takes over: the page left open must not confirm that one.
  const other = await page.context().newPage();
  await other.goto('/login');
  await other.getByRole('link', { name: '카카오로 계속하기' }).click();
  await consent(other, email);
  await expect(other.getByText('카카오로 바로 로그인')).toBeVisible();
  await expect(page.getByText('Google로 바로 로그인')).toBeVisible();
  await page.getByLabel('비밀번호').fill('e2e-password');
  await page.getByRole('button', { name: '확인하고 연결하기' }).click();
  await expect(page.getByTestId('flash-error')).toContainText('완료하지 못했습니다');
  await page.goto('/login');
  await page.getByRole('link', { name: 'Google로 계속하기' }).click();
  await consent(page, email);
  await page.getByLabel('비밀번호').fill('wrong-password');
  await page.getByRole('button', { name: '확인하고 연결하기' }).click();
  await expect(page.getByTestId('flash-error')).toBeVisible();
  await page.getByLabel('비밀번호').fill('e2e-password');
  await page.getByRole('button', { name: '확인하고 연결하기' }).click();
  await expect(page.getByTestId('flash-ok')).toContainText('기존 계정에 연결했습니다');
  await expect(page.getByTestId('workspace-name')).toHaveText('먼저 만든 사업장');
  await logout();

  await page.goto('/login/link');
  await expect(page).toHaveURL(/\/login\?error=oauth_failed$/);
  await page.getByRole('link', { name: 'Google로 계속하기' }).click();
  await consent(page, email);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId('workspace-name')).toHaveText('먼저 만든 사업장');
});

/** Holds back page data on tab changes; what was prefetched is still there at once. */
async function slowPages(page: Page, prefetch: 'keep' | 'drop') {
  await page.route(
    (url) => url.pathname.startsWith('/dashboard'),
    async (route) => {
      const h = route.request().headers();
      if (!h['rsc']) return route.fallback();
      if (h['next-router-prefetch']) return prefetch === 'keep' ? route.fallback() : route.abort();
      await new Promise((r) => setTimeout(r, 2500));
      return route.fallback();
    },
  );
}

test('탭을 누르면 서버 응답 전에 뼈대 화면과 새 탭 표시가 먼저 나온다', async ({ page }) => {
  await start(page);
  await slowPages(page, 'keep');
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  const tab = page.locator('.menu').getByRole('link', { name: '팀', exact: true });
  await tab.click();
  await expect(page.locator('.skeleton')).toBeVisible({ timeout: 1000 });
  await expect(tab).toHaveAttribute('aria-current', 'page', { timeout: 500 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('팀');
  await expect(page.locator('.skeleton')).toHaveCount(0);
});

test('미리 받아 둔 화면이 없어도 탭 표시와 로딩 바가 바로 바뀐다', async ({ page }) => {
  await start(page);
  await slowPages(page, 'drop');
  await page.goto('/dashboard');
  const tab = page.locator('.menu').getByRole('link', { name: '사업장 설정' });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'page', { timeout: 1000 });
  await expect(page.locator('.menu [aria-current]')).toHaveCount(1);
  await expect(page.locator('.nav-progress')).toBeVisible({ timeout: 500 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('사업장 설정');
  await expect(page.locator('.nav-progress')).toHaveCount(0);
});

test('요금제 카드는 선택만 되고, 아래 결제 버튼을 눌러야 결제창이 한 번 열린다', async ({ page }) => {
  await start(page, { bank: false });
  await page.setViewportSize({ width: 375, height: 740 });
  // A real order and a stand-in for the PortOne window, which records the request and is then cancelled.
  const orders: string[] = [];
  await page.route('**/api/billing/portone/prepare', async (route) => {
    const { tier } = route.request().postDataJSON() as { tier: string };
    orders.push(tier);
    await route.fulfill({ json: { mode: 'portone_v2', storeId: 'store-e2e', channelKey: 'channel-key-e2e', paymentId: 'sugeum_e2e', orderName: tier, totalAmount: tier === 'pro' ? 29000 : 49000, redirectUrl: page.url() } });
  });
  await page.route('https://cdn.portone.io/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: `window.asked = []; window.PortOne = { requestPayment: async (r) => { window.asked.push([r.payMethod, r.totalAmount]); return { code: 'USER_CANCEL', message: '결제를 취소했습니다' }; } };`,
    }),
  );
  const asked = () => page.evaluate(() => (window as unknown as { asked: unknown[] }).asked);
  const [pay, pro, business] = [page.getByTestId('pay'), page.getByTestId('plan-pro'), page.getByTestId('plan-business')];

  await page.goto('/dashboard/billing');
  await expect(pro).toContainText('선택됨');
  await expect(pay).toHaveText('Pro 29,000원 결제하기');
  expect((await pay.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Anywhere on a card, including its bottom edge, only selects.
  for (const [card, at] of [[business, 'top'], [pro, 'bottom'], [business, 'bottom']] as const) {
    const box = (await card.boundingBox())!;
    await card.click({ position: { x: box.width / 2, y: at === 'top' ? 30 : box.height - 20 } });
    await expect(card).toContainText('선택됨');
    await expect(card).toHaveCSS('border-top-color', 'rgb(15, 118, 110)');
  }
  await expect(pro).not.toContainText('선택됨');
  await page.getByTestId('plan-free').click();
  await expect(business).toContainText('선택됨');
  await expect(page.getByTestId('chosen')).toHaveText('Business · 49,000원 / 30일');
  await page.getByText('계좌이체').click();
  await page.waitForTimeout(300);
  expect(orders).toEqual([]);

  await expect(pay).toHaveText('Business 49,000원 결제하기');
  await pay.click();
  await expect(page.getByTestId('checkout').getByRole('alert')).toHaveText('결제를 취소했습니다');
  expect(orders).toEqual(['business']);
  expect(await asked()).toEqual([['TRANSFER', 49000]]);
});

test('결제 내역에는 실제로 결제한 건만 사용 기간과 함께 나온다', async ({ page }) => {
  await start(page, { bank: false });
  await page.setViewportSize({ width: 375, height: 740 });
  const order = async (tier: string) => {
    const res = await page.request.post('/api/billing/portone/prepare', { data: { tier }, headers: { 'Sec-Fetch-Site': 'same-origin' } });
    return ((await res.json()) as { paymentId: string }).paymentId;
  };
  const failed = await order('pro');
  const db = new Database('data/e2e/sugeummate.db');
  db.pragma('busy_timeout = 5000');
  expect(db.prepare(`UPDATE billing_payments SET status = 'failed' WHERE payment_id = ?`).run(failed).changes).toBe(1);
  db.close();
  await page.goto('/dashboard/billing');
  await expect(page.getByText('결제 내역이 없습니다.')).toBeVisible();

  const pending = await order('business');
  await buy(page, 'Business');
  await expect(page.getByTestId('current-plan')).toHaveText('Business');
  const rows = page.getByTestId('payments').locator('tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('결제완료');
  for (const id of [failed, pending]) await expect(page.getByText(id)).toHaveCount(0);
  const expires = (await page.getByTestId('plan-expires').innerText()).slice(0, 10);
  await expect(rows.locator('td:nth-child(3)')).toHaveText(new RegExp(`^\\d{4}-\\d{2}-\\d{2} ~ ${expires}$`));
  // Date, pass, period, amount and status are each on one line and inside the card, without scrolling sideways.
  for (const cell of await rows.first().locator('td:nth-child(-n+5)').all()) {
    const box = (await cell.boundingBox())!;
    expect(box.height).toBeLessThan(34);
    expect(box.x + box.width).toBeLessThanOrEqual(375 - 32);
  }
});

test('이용 가이드의 체크리스트가 실제 진행 상황을 따라간다', async ({ page, browser }) => {
  await start(page, { bank: false });
  await page.locator('.menu').getByRole('link', { name: '이용 가이드' }).click();
  await expect(page.getByRole('heading', { name: '이용 가이드', level: 1 })).toBeVisible();
  await expect(page).toHaveTitle(/이용 가이드/);
  const progress = page.getByTestId('guide-progress');
  await expect(progress).toHaveText('0 / 4 완료');
  await page.getByRole('link', { name: '바로 이동: 계좌 등록' }).click();
  await expect(page).toHaveURL(/\/dashboard\/settings$/);
  await addBank(page);
  const client = await openAsClient(browser, await createInvoice(page));
  await expect(client.getByTestId('portal-total')).toBeVisible();
  const invoice = new URL(page.url()).pathname;
  await page.goto('/dashboard/guide');
  await expect(progress).toHaveText('3 / 4 완료');
  await expect(page.getByTestId('guide-preview')).toContainText('국민은행 123456-78-901234');
  await expect(page.getByRole('link', { name: '바로 이동: 거래처 발송' })).toHaveAttribute('href', invoice);
  await expect(page.locator('.faq details')).toHaveCount(5);
  await page.getByText('플랜은 어떻게 다른가요?').click();
  await expect(page.locator('.faq')).toContainText('Pro (29,000원 / 30일)');
  await page.getByRole('link', { name: 'EN' }).click();
  await expect(page.getByRole('heading', { name: 'User guide', level: 1 })).toBeVisible();
  await expect(progress).toHaveText('3 / 4 done');
  // Everything but the user's own data and the won sign is in English.
  expect((await page.locator('#main').innerText()).replace(/한결디자인|국민은행|(?<=\d)원/g, '')).not.toMatch(/[가-힣]/);
});

test('도움말은 화면마다 다르고 문의 창에 지원 이메일이 나온다', async ({ page }) => {
  await start(page, { bank: false });
  const help = page.getByRole('button', { name: '도움말' });
  const tips = page.getByTestId('help-tips');
  await help.click();
  await expect(page.getByRole('dialog', { name: '대시보드 도움말' })).toBeVisible();
  await expect(tips.locator('li')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(tips).toBeHidden();
  await page.locator('.menu').getByRole('link', { name: '새 청구서' }).click();
  await expect(page.getByRole('heading', { name: '새 청구서' })).toBeVisible();
  await help.click();
  await expect(tips).toContainText('할인은');
  await page.getByRole('link', { name: '전체 이용 가이드 보기 →' }).click();
  await expect(page).toHaveURL(/\/dashboard\/guide$/);
  await expect(tips).toBeHidden();

  await page.locator('.side').getByRole('button', { name: '문의하기' }).click();
  const contact = page.getByRole('dialog', { name: '문의하기' });
  await expect(contact.getByTestId('support-email')).toHaveText('support@aiautodeck.com');
  await expect(contact.getByRole('link', { name: '메일 쓰기' })).toHaveAttribute('href', 'mailto:support@aiautodeck.com');
  await contact.getByRole('button', { name: '닫기' }).click();
  await expect(contact).toBeHidden();
  for (const [name, path] of [['이용약관', '/terms'], ['개인정보처리방침', '/privacy'], ['환불정책', '/refund']] as const) await expect(page.locator('.side').getByRole('link', { name })).toHaveAttribute('href', path);
});

test('샘플 청구서는 채워진 채로 열리고 저장하기 전에는 남지 않는다', async ({ page }) => {
  await start(page);
  await page.goto('/dashboard');
  await page.getByRole('link', { name: '1클릭 샘플 청구서 체험' }).click();
  await expect(page.getByTestId('sample-note')).toBeVisible();
  await expect(page.getByLabel('거래처명')).toHaveValue('오름커머스');
  await expect(page.getByTestId('item')).toHaveCount(2);
  await expect(page.getByTestId('sum-total')).toHaveText('1,650,000원');
  await page.goto('/dashboard');
  await expect(page.getByTestId('active-count')).toContainText('0 / 5');
  await page.goto('/dashboard/invoices/new?sample=1');
  await page.getByRole('link', { name: '빈 청구서로 시작' }).click();
  await expect(page.getByLabel('거래처명')).toHaveValue('');
  await expect(page.getByTestId('item')).toHaveCount(1);
  await page.goto('/dashboard/invoices/new?sample=1');
  await page.getByRole('button', { name: '저장하고 링크 만들기' }).click();
  await expect(page.getByTestId('flash-ok')).toContainText('발행했습니다');
  await page.goto('/dashboard');
  await expect(page.getByRole('link', { name: '1클릭 샘플 청구서 체험' })).toHaveCount(0);
});
