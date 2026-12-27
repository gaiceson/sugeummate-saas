// 매일 자정 직후 연체 판정. crontab (한국 시각 00:05, 서버가 UTC라면):
//   5 15 * * * cd /srv/sugeummate && node --env-file=.env scripts/cron-overdue.mjs
const secret = (process.env.CRON_SECRET ?? '').trim();
const port = (process.env.PORT ?? '3903').trim();
if (!secret || secret.startsWith('replace-with-')) {
  console.error('CRON_SECRET이 설정되지 않아 실행하지 않았습니다.');
  process.exit(1);
}
const res = await fetch(`http://127.0.0.1:${port}/api/cron/overdue-check`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(280_000) });
console.log(res.status, await res.text());
if (!res.ok) process.exitCode = 1;
