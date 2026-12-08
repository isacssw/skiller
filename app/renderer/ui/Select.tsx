import type { SelectHTMLAttributes } from 'react';
import { cx } from './cx.ts';
import { FIELD } from './field.ts';

/**
 * A native select in the field style, with its own chevron in from the edge. Native, so the keyboard and VoiceOver
 * work as macOS users expect.
 */
export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cx('relative inline-flex', className?.includes('w-full') && 'w-full')}>
      <select className={cx(FIELD, 'w-full appearance-none pr-8', className)} {...rest} />
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden className="pointer-events-none absolute right-2.5 bottom-[9px] text-grave">
        <path d="M4.5 6.5 8 10l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
