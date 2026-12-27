import type { ReactNode } from 'react';

/** A grey block standing in for text or a control. Sizes are CSS lengths. */
export function Bone({ w, h = '1rem' }: { w: string; h?: string }) {
  return <span className="bone" style={{ width: w, height: h }} />;
}

/** Page frame. Hidden from screen readers: Next.js announces the new page title by itself. */
export function PageSkeleton({ action, children }: { action?: boolean; children: ReactNode }) {
  return (
    <div className="stack skeleton" aria-hidden="true">
      <div className="row between">
        <Bone w="140px" h="2.25rem" />
        {action && <Bone w="92px" h="42px" />}
      </div>
      {children}
    </div>
  );
}

export function CardSkeleton({ rows = 3, field }: { rows?: number; field?: boolean }) {
  return (
    <div className="card stack-s">
      <Bone w="96px" h="1.25rem" />
      {Array.from({ length: rows }, (_, i) => (
        <Bone key={i} w={field || i % 2 === 0 ? '100%' : '72%'} h={field ? '46px' : '1.25rem'} />
      ))}
    </div>
  );
}
