import type { ReactNode } from 'react';
import { cx } from './cx.ts';

/** An on/off switch with its label: for a setting or a choice that is on by default, where a checkbox reads as a form. */
export function Toggle({ on, onChange, disabled, title, children, testid }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; title?: string; children: ReactNode; testid?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} title={title} onClick={() => onChange(!on)} data-testid={testid}
      className="no-drag group flex min-h-8 items-center gap-2.5 rounded-lg text-left text-sm disabled:cursor-default disabled:opacity-40">
      <span aria-hidden className={cx('relative h-[18px] w-8 shrink-0 rounded-full border transition-colors duration-150', on ? 'border-bone bg-bone' : 'border-line-strong bg-void group-hover:border-fog')}>
        <span className={cx('absolute top-[2px] size-3 rounded-full transition-[left,background-color] duration-150 ease-(--ease-out)', on ? 'left-[16px] bg-void' : 'left-[2px] bg-grave')} />
      </span>
      <span className="min-w-0">{children}</span>
    </button>
  );
}
