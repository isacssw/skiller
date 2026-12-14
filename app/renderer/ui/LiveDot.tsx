import { cx } from './cx.ts';

/**
 * The live mark: a small orb of spirit light (the second accent) that breathes while an agent works. It holds still
 * for people who asked for less motion.
 */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span aria-hidden data-testid="live-dot" className={cx('relative inline-flex size-2 shrink-0 align-middle', className)}>
      <span className="spirit-halo absolute inset-0 rounded-full bg-spirit/50 motion-reduce:hidden" />
      <span className="spirit-orb relative inline-flex size-full rounded-full bg-spirit" />
    </span>
  );
}
