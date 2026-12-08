import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx.ts';

/** A card: a panel a step above the canvas, with a hairline edge. */
export function Tile({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('rounded-xl border border-line bg-panel p-3', className)} {...rest} />;
}

/** The small label above a block. */
export function Eyebrow({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('mb-2 text-xs font-medium text-grave first-letter:uppercase', className)}>{children}</div>;
}
