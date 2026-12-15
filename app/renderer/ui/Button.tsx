import type { ComponentProps } from 'react';
import { cx } from './cx.ts';

const TONE = {
  /**
   * The one action that matters on a screen: bone on the dark canvas, like the blade, with a machined edge. Not ready
   * yet (disabled), it steps back to a raised dark fill with its words still readable, never a muddy grey slab.
   */
  primary: 'edge-bone bg-bone text-void border-transparent enabled:hover:bg-white disabled:bg-handle disabled:text-fog disabled:border-line-strong disabled:shadow-none',
  /** A destructive action: blood, the one place the accent marks an action. */
  danger: 'bg-transparent text-blood-hot border-blood/50 enabled:hover:bg-blood-soft enabled:hover:border-blood/70 disabled:opacity-50',
  /** Everyday actions: a quiet raised fill with a light top edge. */
  handle: 'edge-raised bg-handle text-bone border-line-strong enabled:hover:bg-handle-hot enabled:hover:border-white/20 disabled:bg-transparent disabled:text-grave disabled:border-line disabled:shadow-none',
  /** A destructive action that should not outweigh the safe ones beside it: blood text, no edge until hover. */
  'quiet-danger': 'bg-transparent text-blood-hot border-transparent enabled:hover:bg-blood-soft disabled:opacity-50',
  /** Quiet actions: text with a hairline edge. */
  ghost: 'bg-transparent text-fog border-line enabled:hover:bg-ink enabled:hover:text-bone enabled:hover:border-line-strong disabled:text-grave',
} as const;

type Props = ComponentProps<'button'> & {
  tone?: keyof typeof TONE;
  size?: 'sm' | 'md';
  /**
   * A key hint shown after the label (`⌘↵`), for the screen's primary action when that key is bound. Drawn only, not
   * read: say it with `aria-keyshortcuts` where the key really works.
   */
  keys?: string;
};

/** A button. Always `type="button"` unless told otherwise. */
export function Button({ tone = 'handle', size = 'md', keys, className, type = 'button', children, ...rest }: Props) {
  return (
    <button
      type={type}
      className={cx(
        'group/btn no-drag inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium whitespace-nowrap disabled:cursor-default',
        size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
        TONE[tone],
        className,
      )}
      {...rest}
    >
      {children}
      {/* A key hint only where the key would work: a disabled button shows none. */}
      {keys && !rest.disabled ? <kbd aria-hidden className={cx('keycap -mr-0.5 ml-0.5', tone === 'primary' ? 'text-void/60' : 'text-grave')}>{keys}</kbd> : null}
    </button>
  );
}
