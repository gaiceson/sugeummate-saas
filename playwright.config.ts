import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3913);
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  // Every test signs up its own workspace from its own address, so they do not disturb each other.
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL, trace: 'retain-on-failure', locale: 'ko-KR', timezoneId: 'Asia/Seoul' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // Needs `npm run build` first. The script clears the E2E database, then runs `next start`.
    command: 'node scripts/e2e-server.mjs',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: String(PORT),
      APP_URL: baseURL,
      APP_SECRET: 'e2e-secret-e2e-secret-e2e-secret-e2e!',
      DATABASE_URL: 'file:./data/e2e/sugeummate.db',
      UPLOAD_DIR: './data/e2e/uploads',
      ALLOW_SIGNUP: 'true',
      BILLING_PROVIDER: 'portone_v2',
      BILLING_MODE: 'mock',
      NEXT_PUBLIC_PORTONE_STORE_ID: 'store-e2e',
      NEXT_PUBLIC_PORTONE_CHANNEL_KEY: 'channel-key-e2e',
      PORTONE_API_SECRET: 'e2e-placeholder',
      PORTONE_WEBHOOK_SECRET: 'ZTJlLXBsYWNlaG9sZGVyLXdlYmhvb2s=',
      CRON_SECRET: 'e2e-cron',
      OAUTH_MOCK_URL: `http://127.0.0.1:${PORT + 1}`,
      GOOGLE_CLIENT_ID: 'google-e2e',
      GOOGLE_CLIENT_SECRET: 'google-e2e-secret',
      KAKAO_CLIENT_ID: 'kakao-e2e',
      KAKAO_CLIENT_SECRET: 'kakao-e2e-secret',
    },
  },
});
