import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { getAppUrl } from '@/lib/env';
import { getI18n } from '@/lib/i18n/server';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import '@fontsource-variable/hahmlet/index.css';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const { d } = await getI18n();
  return { metadataBase: new URL(getAppUrl()), title: { default: d.meta.title, template: '%s | 수금메이트' }, description: d.meta.description };
}

export const viewport: Viewport = { themeColor: '#0b6b4f' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={(await getI18n()).locale}>
      <body>{children}</body>
    </html>
  );
}
