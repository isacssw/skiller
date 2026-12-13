import type { ReactNode } from 'react';
import { cx } from './cx.ts';
import { Icon } from './Icon.tsx';

/**
 * A note at the bottom of the window that rises in, with an optional action (Undo) and a close. The action is a quiet
 * raised button; `tone: 'danger'` makes it blood, only where the action itself is destructive.
 */
export function Toast({ children, action, onClose }: { children: ReactNode; action?: { label: string; run: () => void; tone?: 'danger' }; onClose: () => void }) {
  return (
    <div role="status" aria-label="Toast" className="no-drag fixed bottom-6 left-1/2 z-50 flex max-w-[calc(100vw-3rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-line-strong bg-ink py-1.5 pr-1.5 pl-4 text-[13px] text-bone shadow-2xl shadow-black">
      <span className="min-w-0 py-1 leading-5">{children}</span>
      <span className="flex shrink-0 items-center gap-1">
        {action ? (
          <button type="button" onClick={action.run}
            className={cx('edge-raised h-7 rounded-lg border px-2.5 text-xs font-medium', action.tone === 'danger' ? 'border-blood/50 text-blood-hot hover:bg-blood-soft' : 'border-line-strong bg-handle text-bone hover:bg-handle-hot')}>
            {action.label}
          </button>
        ) : null}
        <button type="button" onClick={onClose} aria-label="Dismiss" className="grid size-7 place-items-center rounded-lg text-grave hover:bg-ink-hot hover:text-bone"><Icon name="close" className="size-3.5" /></button>
      </span>
    </div>
  );
}
