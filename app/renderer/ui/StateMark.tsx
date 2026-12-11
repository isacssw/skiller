import { cx } from './cx.ts';
import { Icon } from './Icon.tsx';
import { LiveDot } from './LiveDot.tsx';

/**
 * Where an object stands, as one mark from a fixed set (docs/design/style.md, "State marks"), the same on every screen:
 * draft is a dashed outline, approved a solid one with ✓, running a live dot, "in your skills" a bone fill (it changed
 * files your agents load), and a tool's own skill an outline with a lock.
 */
type MarkState = 'draft' | 'approved' | 'running' | 'applied' | 'tool' | 'proposed';

const LOOK: Record<MarkState, string> = {
  draft: 'border border-dashed border-fog/60 text-fog',
  proposed: 'border border-dashed border-fog/60 text-fog',
  approved: 'border border-line-strong text-bone',
  running: 'border border-spirit/40 bg-spirit-soft text-bone',
  applied: 'bg-bone text-void',
  tool: 'border border-line text-grave',
};

const WORD: Record<MarkState, string> = {
  draft: 'Draft', proposed: 'Proposed', approved: 'Approved', running: 'Running', applied: 'In your skills', tool: 'Came with a tool',
};

export function StateMark({ state, children, className, title }: { state: MarkState; children?: React.ReactNode; className?: string; title?: string }) {
  const word = children ?? WORD[state];
  return (
    <span data-state={state} data-testid="state-mark" title={title} className={cx('inline-flex items-center gap-1 rounded-full px-2 text-[11px] leading-[18px] font-medium whitespace-nowrap', LOOK[state], className)}>
      {state === 'running' ? <LiveDot className="size-1.5" /> : null}
      {state === 'approved' ? <Icon name="check" className="size-3" /> : null}
      {state === 'applied' ? <Icon name="pen" className="size-3" /> : null}
      {state === 'tool' ? <Icon name="lock" className="size-3" /> : null}
      {word}
    </span>
  );
}

/**
 * Said at a button: whether pressing it changes skill files your agents load. `writes`: it does, and Undo follows.
 * `safe`: it doesn't, for a button a newcomer could mistake for one that does.
 */
export function SkillsTouch({ writes, className }: { writes: boolean; className?: string }) {
  return (
    <span data-testid={writes ? 'writes-skills' : 'skills-untouched'} className={cx('inline-flex items-center gap-1 text-[11px] whitespace-nowrap', writes ? 'text-bone' : 'text-grave', className)}>
      <Icon name={writes ? 'pen' : 'lock'} className="size-3" />
      {writes ? 'Changes your skills · Undo after' : 'Your skills aren’t touched'}
    </span>
  );
}
