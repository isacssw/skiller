import { useEffect, useRef, useState } from 'react';
import { Button } from './Button.tsx';
import { DRAFT_SIZES, DRAFT_SIZE_HINT, draftTasks } from './draft-size.logic.ts';
import { Icon } from './Icon.tsx';

/**
 * Deep check for one target (drafts its eval): a button that opens the two sizes, Quick draft (3 tasks) and Full draft (6–8 tasks). A
 * choice drafts at once; `tasks` is null for a full draft, the agent's own pick. Escape or a click outside closes it.
 */
export function DraftEvalMenu({ onDraft, tone = 'handle', disabled }: { onDraft: (tasks: number | null) => void; tone?: 'primary' | 'handle' | undefined; disabled?: boolean | undefined }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  return (
    <div ref={box} className="relative" data-testid="draft-eval-menu">
      <Button ref={trigger} tone={tone} disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>Deep check<Icon name="chevron-down" /></Button>
      {open ? (
        <div className="absolute top-9 right-0 z-20 w-64 rounded-xl border border-line-strong bg-panel p-1.5 shadow-2xl shadow-black" role="menu" aria-label="Draft size">
          {DRAFT_SIZES.map((d) => (
            <button key={d.value} type="button" role="menuitem" onClick={() => { setOpen(false); onDraft(draftTasks(d.value)); }}
              className="no-drag flex h-8 w-full items-center rounded-lg px-2 text-left text-[13px] text-bone hover:bg-ink focus-visible:bg-ink focus-visible:outline-none">
              {d.label}
            </button>
          ))}
          <p className="px-2 pt-1 pb-1 text-[11px] text-grave">{DRAFT_SIZE_HINT}</p>
        </div>
      ) : null}
    </div>
  );
}
