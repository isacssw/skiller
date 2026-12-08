import type { ReactNode } from 'react';

/** A note at the bottom of the window, with an optional action (Undo) and a close. */
export function Toast({ children, action, onClose }: { children: ReactNode; action?: { label: string; run: () => void }; onClose: () => void }) {
  return (
    <div role="status" aria-label="Toast" className="no-drag fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-xl border border-line-strong bg-panel shadow-2xl shadow-black px-4 py-2.5 text-sm font-semibold text-bone">
      <span>{children}</span>
      {action ? <button type="button" onClick={action.run} className="rounded-lg bg-blood px-2.5 py-0.5 text-xs font-medium text-white hover:bg-blood-hot">{action.label}</button> : null}
      <button type="button" onClick={onClose} aria-label="Dismiss" className="text-fog hover:text-bone">✕</button>
    </div>
  );
}
