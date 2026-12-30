'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Dict } from '@/lib/i18n';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { CopyButton } from './CopyButton';
import { DialogButton } from './Dialog';

export function ContactButton({ t, copied, className }: { t: Dict['support']; copied: string; className?: string }) {
  return (
    <DialogButton trigger={t.contact} triggerClass={className} title={t.contact} close={t.close}>
      <p>{t.contactBody}</p>
      <p className="support-email" data-testid="support-email">
        {SUPPORT_EMAIL}
      </p>
      <div className="row">
        <CopyButton text={SUPPORT_EMAIL} label={t.copyEmail} done={copied} className="btn" />
        <a className="btn btn-line" href={`mailto:${SUPPORT_EMAIL}`}>
          {t.writeEmail}
        </a>
      </div>
    </DialogButton>
  );
}

type TipKey = keyof Dict['support']['tips'];

export function tipKey(path: string): TipKey {
  if (path === '/dashboard/invoices/new') return 'newInvoice';
  if (path.startsWith('/dashboard/invoices/')) return path.endsWith('/edit') ? 'edit' : 'invoice';
  const page = path.split('/')[2];
  return page === 'settings' || page === 'team' || page === 'billing' || page === 'guide' ? page : 'dashboard';
}

export function HelpButton({ t }: { t: Dict['support'] }) {
  const { title, lines } = t.tips[tipKey(usePathname())];
  const trigger = (
    <>
      <span aria-hidden="true">?</span> {t.help}
    </>
  );
  return (
    <DialogButton trigger={trigger} triggerClass="btn btn-line btn-s" title={title} close={t.close} className="sheet-help">
      <ul className="tips" data-testid="help-tips">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <Link href="/dashboard/guide">{t.fullGuide}</Link>
    </DialogButton>
  );
}
