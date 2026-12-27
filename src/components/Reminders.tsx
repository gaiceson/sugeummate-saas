'use client';

import { useState } from 'react';
import type { Dict } from '@/lib/i18n';
import { buildReminder, CHANNELS, REMINDER_KINDS, type Channel, type ReminderContext, type ReminderKind } from '@/lib/reminders';
import { CopyButton } from './CopyButton';

export function Reminders({ ctx, suggested, t, copied }: { ctx: ReminderContext; suggested: ReminderKind; t: Dict['detail']; copied: string }) {
  const [kind, setKind] = useState<ReminderKind>(suggested);
  const [channel, setChannel] = useState<Channel>('kakao');
  const message = buildReminder(kind, channel, ctx);
  return (
    <div className="stack-s" data-testid="reminders">
      <div className="tabs" role="group" aria-label={t.reminders}>
        {REMINDER_KINDS.map((k) => (
          <button key={k} type="button" className="tab" aria-pressed={k === kind} onClick={() => setKind(k)}>
            {t.kinds[k]}
            {k === suggested && ` (${t.suggested})`}
          </button>
        ))}
      </div>
      <div className="tabs" role="group">
        {CHANNELS.map((c) => (
          <button key={c} type="button" className="tab" aria-pressed={c === channel} onClick={() => setChannel(c)}>
            {t.channels[c]}
          </button>
        ))}
      </div>
      {channel === 'email' && (
        <p>
          <span className="soft small">{t.subject}</span> {message.subject}
        </p>
      )}
      <p className="message" lang="ko" data-testid="reminder-body">
        {message.body}
      </p>
      <div className="row">
        <CopyButton key={`${kind}-${channel}`} text={message.body} label={t.copyBody} done={copied} className="btn" />
        {channel === 'email' && <CopyButton key={`s-${kind}`} text={message.subject} label={t.copySubject} done={copied} />}
      </div>
    </div>
  );
}
