import { getI18n } from '@/lib/i18n/server';

export default async function PortalNotFound() {
  const { d } = await getI18n();
  return (
    <main className="auth card stack-s" id="main">
      <h1>{d.portal.invalidTitle}</h1>
      <p className="soft">{d.portal.invalidBody}</p>
    </main>
  );
}
