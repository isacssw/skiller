import { cx } from './cx.ts';

/** The live mark: a small dot that pulses while something runs. It holds still for people who asked for less motion. */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span aria-hidden data-testid="live-dot" className={cx('relative inline-flex size-2 shrink-0 align-middle', className)}>
      <span className="absolute inset-0 animate-ping rounded-full bg-bone/60 motion-reduce:hidden" />
      <span className="relative inline-flex size-2 rounded-full bg-bone" />
    </span>
  );
}
