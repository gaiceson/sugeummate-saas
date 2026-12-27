import Link from 'next/link';
import { teamAction } from '@/app/actions';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Flash, type SearchParams } from '@/components/Flash';
import { InviteForm } from '@/components/InviteForm';
import { requireAuth } from '@/lib/auth/current';
import { kstDateTime } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { getI18n } from '@/lib/i18n/server';
import { limitsFor } from '@/lib/plans';
import { listTeam } from '@/lib/services/auth';

export default async function TeamPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { user, workspace } = await requireAuth();
  const { d } = await getI18n();
  const t = d.team;
  const owner = user.role === 'owner';
  const { members, invitations } = listTeam(getDb(), workspace.id);
  return (
    <div className="stack">
      <h1>{t.title}</h1>
      <Flash d={d} params={await searchParams} />
      <section className="card">
        <h2>{t.members}</h2>
        <table>
          <tbody>
            {members.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td>
                <td className="small soft">{m.email}</td>
                <td>{m.role === 'owner' ? t.owner : t.member}</td>
                <td className="right">
                  {owner && m.role === 'member' && (
                    <form action={teamAction}>
                      <input type="hidden" name="id" value={m.id} />
                      <ConfirmButton message={t.removeConfirm} className="btn btn-danger btn-s">
                        {t.remove}
                      </ConfirmButton>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {owner && (
        <section className="card">
          <h2>{t.invite}</h2>
          {limitsFor(workspace).team ? (
            <div className="stack-s">
              <p className="soft small">{t.inviteHint}</p>
              <InviteForm d={d} />
            </div>
          ) : (
            <div className="notice" data-testid="team-locked">
              <p>{t.locked}</p>
              <Link href="/dashboard/billing" className="btn btn-s">
                {d.common.upgrade}
              </Link>
            </div>
          )}
        </section>
      )}
      {owner && invitations.length > 0 && (
        <section className="card">
          <h2>{t.pending}</h2>
          <table>
            <tbody>
              {invitations.map((i) => (
                <tr key={i.id}>
                  <td>{i.email}</td>
                  <td className="small soft">
                    {t.until} {kstDateTime(i.expires_at)}
                  </td>
                  <td className="right">
                    <form action={teamAction}>
                      <input type="hidden" name="id" value={i.id} />
                      <input type="hidden" name="op" value="revoke" />
                      <button className="btn btn-line btn-s">{t.revoke}</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
