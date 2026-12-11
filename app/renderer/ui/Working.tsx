import type { ReactNode } from 'react';
import { cx } from './cx.ts';
import { LiveDot } from './LiveDot.tsx';

/**
 * An agent at work, said the same way everywhere: the spirit orb and its words with a glint passing along them.
 * `role="status"`, so a screen reader hears it once.
 */
export function Working({ children, className, testid }: { children: ReactNode; className?: string; testid?: string }) {
  return (
    <span role="status" data-testid={testid} data-working className={cx('inline-flex items-center gap-2 text-sm text-bone', className)}>
      <LiveDot />
      <span className="spirit-glint motion-reduce:[-webkit-text-fill-color:currentColor] motion-reduce:[background:none]">{children}</span>
    </span>
  );
}
