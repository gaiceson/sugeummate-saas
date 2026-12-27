import Link from 'next/link';
import { removeFileAction, uploadAction } from '@/app/actions';
import { Flash, type SearchParams } from '@/components/Flash';
import { SettingsForm } from '@/components/SettingsForm';
import { requireAuth } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { limitsFor } from '@/lib/plans';
import { fileAllowed, FILE_KINDS, listFiles } from '@/lib/services/workspace';

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { user, workspace: w } = await requireAuth();
  const { d } = await getI18n();
  const t = d.settings;
  const owner = user.role === 'owner';
  const files = listFiles(getDb(), w.id);
  const names = { biz_license: d.portal.biz_license, bankbook: d.portal.bankbook, logo: t.logo };

  return (
    <div className="stack">
      <h1>{t.title}</h1>
      <Flash d={d} params={await searchParams} />
      {!owner && <p className="notice">{t.ownerOnly}</p>}
      <SettingsForm
        d={d}
        readOnly={!owner}
        branding={limitsFor(w).branding}
        initial={{ name: w.name, bizNo: w.biz_no, ceoName: w.ceo_name, contact: w.contact, bankName: w.bank_name, bankAccount: w.bank_account, bankHolder: w.bank_holder, portalMessage: w.portal_message }}
      />
      <section className="card">
        <h2>{t.files}</h2>
        <p className="soft small">{t.filesHint}</p>
        <div className="cols" style={{ marginTop: 16 }}>
          {FILE_KINDS.map((kind) => {
            const file = files[kind];
            return (
              <div key={kind} className="stack-s" data-testid={`file-${kind}`}>
                <h3>{names[kind]}</h3>
                {file ? (
                  <div className="row">
                    <a href={`/api/files/${kind}`}>{file.filename}</a>
                    {owner && (
                      <form action={removeFileAction}>
                        <input type="hidden" name="kind" value={kind} />
                        <button className="btn btn-danger btn-s">{d.common.delete}</button>
                      </form>
                    )}
                  </div>
                ) : (
                  <p className="soft small">{t.noFile}</p>
                )}
                {!fileAllowed(w, kind) ? (
                  <p className="small">
                    {kind === 'logo' ? t.locked : t.filesLocked} <Link href="/dashboard/billing">{d.common.upgrade}</Link>
                  </p>
                ) : (
                  owner && (
                    <form action={uploadAction} className="stack-s">
                      <input type="hidden" name="kind" value={kind} />
                      <input type="file" name="file" required aria-label={names[kind]} accept={kind === 'logo' ? 'image/png,image/jpeg' : 'application/pdf,image/png,image/jpeg'} />
                      <button className="btn btn-line btn-s">{t.upload}</button>
                    </form>
                  )
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
