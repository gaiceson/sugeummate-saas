// Runs `next start` against a clean, isolated E2E data directory.
import { mkdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { startOAuthMock } from './e2e-oauth-mock.mjs';

rmSync('data/e2e', { recursive: true, force: true });
mkdirSync('data/e2e', { recursive: true });
startOAuthMock(Number(new URL(process.env.OAUTH_MOCK_URL).port));
const nextBin = createRequire(import.meta.url).resolve('next/dist/bin/next');
const child = spawn(process.execPath, [nextBin, 'start', '-p', process.env.PORT ?? '3913'], { stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
