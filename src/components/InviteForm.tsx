'use client';

import { useActionState } from 'react';
import { inviteAction, type InviteState } from '@/app/actions';
import type { Dict } from '@/lib/i18n';
import { CopyButton } from './CopyButton';
import { ErrorText, OkText } from './Flash';

export function InviteForm({ d }: { d: Dict }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteAction, { error: null });
  return (
    <form action={action} className="stack-s">
      {state.error && <ErrorText>{d.errors[state.error]}</ErrorText>}
      <div className="row">
        <input className="linkbox" name="email" type="email" required aria-label={d.auth.email} placeholder={d.auth.email} maxLength={254} />
        <button className="btn" disabled={pending}>
          {d.team.inviteCta}
        </button>
      </div>
      {state.link && (
        <>
          <OkText>{d.team.linkReady}</OkText>
          <div className="row">
            <input className="linkbox" readOnly value={state.link} aria-label={d.team.invite} data-testid="invite-link" />
            <CopyButton text={state.link} label={d.detail.copyLink} done={d.common.copied} />
          </div>
        </>
      )}
    </form>
  );
}
