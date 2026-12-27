import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Every test file gets its own throwaway upload directory and a deterministic environment.
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sugeummate-test-'));
Object.assign(process.env, {
  APP_URL: 'https://sugeummate.test',
  APP_SECRET: 'test-secret-test-secret-test-secret-0123456789',
  ALLOW_SIGNUP: 'true',
  BILLING_PROVIDER: 'portone_v2',
  BILLING_MODE: 'portone_v2',
  NEXT_PUBLIC_PORTONE_STORE_ID: 'store-test',
  NEXT_PUBLIC_PORTONE_CHANNEL_KEY: 'channel-key-test',
  PORTONE_API_SECRET: 'api-placeholder',
  PORTONE_WEBHOOK_SECRET: Buffer.from('webhook-placeholder').toString('base64'),
  CRON_SECRET: 'cron-placeholder',
});
delete process.env.PORTONE_ALLOW_TEST_CHANNEL;
