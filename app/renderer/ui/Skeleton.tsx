import { cx } from './cx.ts';

/**
 * A placeholder the size of what loads, so nothing shifts when it arrives: ink bars with a slow sheen. `lines` stacks
 * that many bars, the last one shorter. Hidden from screen readers; the region around it says it is loading.
 */
export function Skeleton({ lines = 1, className }: { lines?: number; className?: string }) {
  return (
    <span aria-hidden data-testid="skeleton" className={cx('flex flex-col gap-2', className)}>
      {Array.from({ length: lines }, (_, i) => <span key={i} className={cx('skeleton block h-3', i === lines - 1 && lines > 1 ? 'w-2/3' : 'w-full')} />)}
    </span>
  );
}
