import { cx } from './cx.ts';
import type { LoopStepView } from './loop.logic.ts';

/**
 * The loop from your skills to proof that a change helped, as a stepper: done steps ticked, the current one raised,
 * later ones quiet. It answers "where am I, and are my skills getting better" without reading a sentence.
 */
export function LoopStepper({ steps, className, label = 'The loop' }: { steps: LoopStepView[]; className?: string; label?: string }) {
  return (
    <ol aria-label={label} data-testid="loop-stepper" className={cx('flex min-w-0 items-center gap-1 text-[12px]', className)}>
      {steps.map((s, i) => (
        <li key={s.id} data-step={s.id} data-state={s.state} aria-current={s.state === 'now' ? 'step' : undefined} className="flex min-w-0 items-center gap-1">
          {i > 0 ? <span aria-hidden className={cx('h-px w-3 shrink-0', s.state === 'later' ? 'bg-line' : 'bg-fog/50')} /> : null}
          <span title={s.detail} className={cx('flex items-center gap-1 rounded-full px-2 py-0.5 whitespace-nowrap',
            s.state === 'done' && 'text-fog',
            s.state === 'now' && 'bg-bone font-medium text-void',
            s.state === 'later' && 'text-grave')}>
            <span aria-hidden className={cx('grid size-3.5 place-items-center rounded-full text-[9px] leading-none',
              s.state === 'done' && 'bg-fog/25 text-bone', s.state === 'now' && 'bg-void text-bone', s.state === 'later' && 'border border-line-strong')}>
              {s.glyph ?? (s.state === 'done' ? '✓' : s.state === 'now' ? i + 1 : '')}
            </span>
            {s.short}
            <span className="sr-only">{s.glyph ? '' : s.state === 'done' ? ' (done)' : s.state === 'now' ? ' (you are here)' : ''}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
