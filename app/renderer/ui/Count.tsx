import { cx } from './cx.ts';
import { countMs } from './motion.logic.ts';

/**
 * A number that counts to its value, in CSS: the element's own text is always the true number (what a screen reader,
 * a copy or a drive reads, kept invisible underneath), and a painted copy over it counts there (`.count` in
 * styles.css). `enter` counts up when it first shows, from `from` (an earlier score beside it, so it climbs from there
 * and never drops to 0 first) or else from 0; any later change counts from the old value. Tabular, so the line never
 * shivers. With less motion it is just the number.
 */
export function Count({ value, enter = false, from = 0, className, testid }: { value: number; enter?: boolean; from?: number; className?: string; testid?: string }) {
  const style = { '--count': value, '--count-from': from, '--count-ms': `${countMs(enter ? from : value, value)}ms` };
  return (
    <span className={cx('count tabular-nums', className)} data-enter={enter || undefined} style={style} data-testid={testid}>
      <span className="count-value">{value}</span>
    </span>
  );
}
