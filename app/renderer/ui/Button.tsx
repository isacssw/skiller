import type { ComponentProps } from 'react';
import { cx } from './cx.ts';

const TONE = {
  /** The one action that matters on a screen: bone on the dark canvas, like the blade. */
  primary: 'bg-bone text-void border-transparent hover:bg-white',
  /** A destructive action: blood, the one place the accent marks an action. */
  danger: 'bg-transparent text-blood-hot border-blood/50 hover:bg-blood-soft',
  /** Everyday actions: a quiet raised fill. */
  handle: 'bg-handle text-bone border-line-strong hover:bg-handle-hot',
  /** A destructive action that should not outweigh the safe ones beside it: blood text, no edge until hover. */
  'quiet-danger': 'bg-transparent text-blood-hot border-transparent hover:bg-blood-soft',
  /** Quiet actions: text with a hairline edge. */
  ghost: 'bg-transparent text-fog border-line hover:bg-ink hover:text-bone',
} as const;

type Props = ComponentProps<'button'> & { tone?: keyof typeof TONE; size?: 'sm' | 'md' };

/** A button. Always `type="button"` unless told otherwise. */
export function Button({ tone = 'handle', size = 'md', className, type = 'button', ...rest }: Props) {
  return (
    <button
      type={type}
      className={cx(
        'no-drag inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium whitespace-nowrap transition-colors disabled:cursor-default disabled:opacity-40',
        size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
        TONE[tone],
        className,
      )}
      {...rest}
    />
  );
}
