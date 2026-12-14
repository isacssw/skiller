import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../cx.ts';
import { AgentReply } from './AgentReply.tsx';
import { follow, FOLLOWING, nearEnd, type ChatRow, type Follow } from './chat.logic.ts';
import { WorkRow } from './WorkLog.tsx';

/** Your message: a bubble on the right. */
function YouBubble({ text }: { text: string }) {
  return <div className="chat-you selectable">{text}</div>;
}

/** Rows of a chat, in order: your bubbles, the agent's tools per turn, its replies. */
export function ChatRows({ rows }: { rows: ChatRow[] }) {
  return (
    <>
      {rows.map((r) => (
        <div key={r.key} className="chat-row rise-in" data-kind={r.kind} data-live={('live' in r && r.live) || undefined}>
          {r.kind === 'you' ? <YouBubble text={r.text} /> : r.kind === 'agent' ? <AgentReply text={r.text} live={r.live} /> : <WorkRow row={r} />}
        </div>
      ))}
    </>
  );
}

/**
 * A scrolling chat log that follows its end while the agent writes, until you scroll up: then it stays where you are,
 * and "Jump to latest" brings you back. The composer goes under it (`composer`), pinned to the bottom of the chat.
 */
export function ChatLog({ label, children, composer, className, testid }: {
  label: string; children: ReactNode; composer?: ReactNode; className?: string; testid?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const state = useRef<Follow>(FOLLOWING);
  const [jump, setJump] = useState(false);
  // A tab stop only when there is something to scroll: a short log is read with the page, not stopped at.
  const [scrolls, setScrolls] = useState(false);

  const toEnd = useCallback((smooth?: boolean) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);
  const set = (next: Follow) => {
    state.current = next;
    const el = scroller.current;
    setJump(next.mode === 'released' && el !== null && !nearEnd(el));
  };
  const navigated = () => set(follow(state.current, 'navigated'));

  // New content: stay at the end while following.
  useLayoutEffect(() => { if (state.current.mode === 'following') toEnd(); });
  useEffect(() => {
    const box = inner.current;
    if (!box) return;
    const seen = new ResizeObserver(() => {
      const el = scroller.current;
      if (el) setScrolls(el.scrollHeight > el.clientHeight + 1);
      if (state.current.mode === 'following') toEnd();
      else if (el) setJump(!nearEnd(el));
    });
    seen.observe(box);
    if (scroller.current) seen.observe(scroller.current);
    return () => seen.disconnect();
  }, [toEnd]);

  return (
    <div className={cx('chat', className)} data-testid={testid}>
      <div className="chat-viewport">
        <div ref={scroller} role="log" aria-label={label} aria-live="polite" tabIndex={scrolls ? 0 : -1} className="chat-scroll"
          onWheel={(e) => { if (e.deltaY < 0) navigated(); }}
          onTouchMove={navigated}
          onKeyDown={(e) => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) navigated(); }}
          // A press on the log itself (not on its content) is on its scrollbar.
          onPointerDown={(e) => { if (e.target === e.currentTarget) navigated(); }}
          onScroll={(e) => set(follow(state.current, nearEnd(e.currentTarget) ? 'reachedEnd' : 'leftEnd'))}>
          <div ref={inner} className="chat-col">{children}</div>
        </div>
        {jump ? (
          <button type="button" className="chat-jump no-drag" data-testid="chat-jump"
            onPointerDown={(e) => e.preventDefault()} // the composer keeps its focus
            onClick={() => { state.current = FOLLOWING; setJump(false); toEnd(true); }}>
            Jump to latest ↓
          </button>
        ) : null}
      </div>
      {composer}
    </div>
  );
}
