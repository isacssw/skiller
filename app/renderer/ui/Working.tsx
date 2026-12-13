import { useEffect, useState, type ReactNode } from 'react';
import { cx } from './cx.ts';
import { LiveDot } from './LiveDot.tsx';
import { elapsedWords } from './working.logic.ts';

/**
 * An agent at work, said the same way everywhere: the spirit orb and its words with a glint passing along them.
 * `role="status"`, so a screen reader hears it once.
 *
 * How long it has been at it, as a quiet "· 12s" after the words (tabular, so the line doesn't shiver): give `since`
 * (when it started, ms since the epoch) and it ticks on its own each second, or `elapsed` (ms) when the caller keeps
 * the clock. Shown once past 3 s, so a quick step never flashes a zero. The time is not part of the status read out.
 */
export function Working({ children, className, testid, since, elapsed }: { children: ReactNode; className?: string; testid?: string; since?: number; elapsed?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === undefined) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  const ms = elapsed ?? (since === undefined ? undefined : now - since);
  const time = ms === undefined ? null : elapsedWords(ms);
  return (
    <span role="status" data-testid={testid} data-working className={cx('inline-flex items-center gap-2 text-sm text-bone', className)}>
      <LiveDot />
      <span className="spirit-glint motion-reduce:[-webkit-text-fill-color:currentColor] motion-reduce:[background:none]">{children}</span>
      {time ? <span aria-hidden data-testid="working-elapsed" className="-ml-1 text-grave tabular-nums">· {time}</span> : null}
    </span>
  );
}
