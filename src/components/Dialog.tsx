'use client';

import { useId, useRef, type ReactNode } from 'react';

interface Props {
  trigger: ReactNode;
  triggerClass?: string;
  title: string;
  close: string;
  /** Where the dialog sits: centred by default, or under the help button. */
  className?: string;
  children: ReactNode;
}

/** A button and the native modal it opens. The browser handles Esc and keeps the focus inside. */
export function DialogButton({ trigger, triggerClass = 'btn btn-line', title, close, className = '', children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  return (
    <>
      <button type="button" className={triggerClass} aria-haspopup="dialog" onClick={() => ref.current?.showModal()}>
        {trigger}
      </button>
      <dialog
        ref={ref}
        className={`sheet ${className}`}
        aria-labelledby={id}
        onClick={(e) => {
          // On the backdrop, or on a link: the layout stays mounted, so the dialog would outlive the page it was opened on.
          if (e.target === e.currentTarget || (e.target as Element).closest('a')) ref.current?.close();
        }}
      >
        <div className="sheet-body">
          <div className="row between">
            <h2 id={id}>{title}</h2>
            <button type="button" className="btn btn-line btn-s" onClick={() => ref.current?.close()}>
              {close}
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}
