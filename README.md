# 수금메이트 (SugeumMate)

프리랜서·1인 에이전시·소상공인을 위한 청구서 링크, 세금계산서 요청, 미수금 추적 SaaS.

- 거래처 전용 링크(`/p/[token]`): 로그인 없이 청구 확인, 계좌 복사, 입금 알림, 세금계산서 발행 요청
- 세금 계산: 부가세 별도 / 부가세 포함 / 3.3% 원천징수
- 미수금 현황, 자동 연체 판정, 톤별 안내·독촉 문구, 세무사용 CSV
- 30일 이용권 결제(포트원 V2 + KICC 이지페이), 자동 결제 없음

Next.js 16 · React 19 · better-sqlite3 · Node 22 이상

## 로컬 실행

```bash
npm ci
cp .env.example .env   # APP_URL=http://localhost:3903, BILLING_MODE=mock, SEED_PASSWORD 설정
npm run db:seed        # 데모 사업장과 청구서 6건
npm run dev            # http://localhost:3903
```

## 검증

```bash
npm run typecheck && npm run lint && npm test
npm run build && npx playwright test
```

## 배포 (Hostinger VPS + Cloudflare Tunnel)

```bash
git clone https://github.com/gaiceson/sugeummate-saas.git /srv/sugeummate && cd /srv/sugeummate
npm ci && cp .env.example .env    # 값을 채운 뒤
npm run build && npm run db:migrate
npm start                         # 127.0.0.1:3903, systemd나 pm2로 상시 실행
```

- Cloudflare Tunnel의 Public Hostname `sugeummate.aiautodeck.com`을 `http://localhost:3903`에 연결합니다.
- 앱은 127.0.0.1에서만 대기합니다. IP 제한이 `CF-Connecting-IP`를 신뢰하므로 포트를 외부에 직접 열지 마세요.
- 연체 판정과 결제 대사(환불·누락 확인) 크론(한국 시각 00:05, 서버가 UTC인 경우): `5 15 * * * cd /srv/sugeummate && npm run cron:overdue`
- `data/`(DB와 업로드 파일)를 백업하세요. 실행 중에는 `sqlite3 data/sugeummate.db ".backup backup.db"`를 사용합니다.
- `APP_SECRET`을 바꾸면 이미 보낸 거래처 링크가 모두 닫힙니다.

## 간편 로그인 연결

`.env`에 값이 있는 서비스만 버튼이 나타납니다. 바꾼 뒤에는 앱을 다시 시작하세요.

- **Google**: Google Cloud 콘솔에서 웹 애플리케이션용 OAuth 클라이언트를 만들고 승인된 리디렉션 URI에 `https://sugeummate.aiautodeck.com/api/auth/oauth/google/callback`을 등록합니다. 동의 화면을 프로덕션으로 게시해야 누구나 로그인할 수 있습니다.
- **카카오**: 카카오 로그인을 켜고 Redirect URI에 `https://sugeummate.aiautodeck.com/api/auth/oauth/kakao/callback`을 등록합니다. 동의항목에서 닉네임과 카카오계정(이메일)을 설정하세요. `KAKAO_CLIENT_ID`는 REST API 키입니다. 새 키는 Client Secret이 기본으로 켜져 있으니 `KAKAO_CLIENT_SECRET`도 넣으세요.
- 인증된 이메일만 받습니다. 같은 이메일의 비밀번호 계정이 있으면 처음 한 번 그 비밀번호를 확인한 뒤 연결합니다. 이메일 가입은 메일 소유를 확인하지 않으므로, 남이 먼저 만들어 둔 계정에 연결되는 것을 막기 위해서입니다.
- `OAUTH_MOCK_URL`은 테스트용이며, 앱과 모의 서버가 모두 로컬 주소일 때만 동작합니다.

## 결제 연결

1. 포트원 콘솔에서 **이지페이(KICC) 신모듈** 채널을 만들고 상점 ID, 채널 키, V2 API Secret을 `.env`에 넣습니다.
2. 웹훅(버전 `2024-04-25`) URL을 `https://sugeummate.aiautodeck.com/api/webhooks/portone`으로 등록하고 시크릿을 `PORTONE_WEBHOOK_SECRET`에 넣습니다.
3. `NEXT_PUBLIC_PORTONE_EASY_PAY`에는 KICC와 계약한 간편결제만 적습니다.

값이 하나라도 비어 있으면 결제 화면이 꺼집니다. 테스트 채널로 확인할 때만 `PORTONE_ALLOW_TEST_CHANNEL=true`를 쓰고, 끝나면 끄세요. 끈 뒤 `npm run cron:overdue`를 한 번 실행하면 테스트 결제로 받은 이용권이 회수됩니다.

### 결제 규칙

- 주문은 서버가 먼저 등록합니다. 완료 시 `GET https://api.portone.io/payments/{paymentId}`로 상태, 금액, 통화(KRW), 상점, 채널을 확인합니다.
- 주문번호는 `sugeum_{workspaceId}_{tier}_{ts}`이며 **KICC 한도가 40자**라서 workspaceId는 10자로 고정합니다.
- 브라우저 확인과 웹훅이 겹치거나 반복되어도 이용권은 한 번만 적용됩니다.
- 같은 이용권 연장은 남은 기간 + 30일, Pro → Business는 남은 Pro 기간을 29:49로 환산합니다.
- 환불은 포트원 콘솔에서 취소합니다. **전액·부분 취소 모두 해당 결제의 이용권을 종료**합니다.

## 상태

`작성중 → 청구발송 → 열람됨 → 세금계산서 요청 / 입금확인 대기 → 입금완료 / 연체(D+N)`

상태는 `deriveStatus()`(`src/lib/services/invoices.ts`) 한 곳에서만 결정합니다. 활성 청구서는 입금완료 전의 모든 청구서(작성중 포함)입니다.
