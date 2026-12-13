import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../cx.ts';
import { Working } from '../Working.tsx';
import { AgentReply } from './AgentReply.tsx';
import { ChatIcon, type ChatIconName } from './ChatIcon.tsx';
import { secondsSince, workedLine, workingFor, type ChatRow, type ToolLine } from './chat.logic.ts';

/**
 * One line of what the agent did: an icon by its kind, the title cut to one line (whole on hover), a blood ✗ when it
 * failed. The tool it is in now has a spirit shine passing along its title.
 */
export function ToolRow({ icon, title, failed, open, tone, gutter, children, testid, event, prose, wrap }: {
  icon: ChatIconName; title: string; failed?: boolean; open?: boolean; tone?: 'plain' | 'quiet' | 'bone' | 'blood'; gutter?: string;
  /** A title that must read whole (a refused connection): wrapped, never cut to a line. */
  wrap?: boolean;
  /** The agent's own words: read as Markdown, whole, not cut to a line. */
  prose?: boolean;
  /** More under the title (an event's detail), wrapped. */
  children?: ReactNode; testid?: string; event?: string;
}) {
  return (
    <li className="chat-tool rise-in" data-failed={failed || undefined} data-open={open || undefined} data-tone={tone} data-testid={testid} data-event={event}>
      {gutter !== undefined ? <span className="chat-gutter">{gutter}</span> : null}
      <span className="chat-tool-icon"><ChatIcon name={icon} /></span>
      <span className="min-w-0 flex-1">
        {prose ? <AgentReply text={title} className="chat-tool-prose" /> : <span className={cx(wrap ? 'block pt-[2px] break-words' : 'chat-tool-title', open && 'chat-shine')} title={wrap ? undefined : title}>{title}</span>}
        {children}
      </span>
      {failed ? <span className="chat-tool-x" role="img" aria-label="failed">✗</span> : null}
    </li>
  );
}

/** The tools of one turn. */
export function ToolList({ tools, label = 'Tools' }: { tools: ToolLine[]; label?: string }) {
  return (
    <ul className="chat-tools" aria-label={label}>
      {tools.map((t) => <ToolRow key={t.id} icon={t.icon} title={t.title} failed={t.failed} open={t.open} />)}
    </ul>
  );
}

/** The live turn shows its last few tools; the earlier ones are counted, so the log doesn't grow a wall. */
const LIVE_SHOWN = 4;

/**
 * A turn's tools: while it goes, its latest calls with the open one shining; once done, one quiet row
 * ("Worked for 12s · 4 tools") that opens to the list.
 */
export function WorkRow({ row }: { row: Extract<ChatRow, { kind: 'work' }> }) {
  const [open, setOpen] = useState(false);
  if (row.live) {
    const hidden = Math.max(0, row.tools.length - LIVE_SHOWN);
    return (
      <div data-testid="chat-work" data-live>
        {hidden ? <p className="chat-meta pl-[30px]">{hidden} earlier</p> : null}
        <ToolList tools={row.tools.slice(-LIVE_SHOWN)} />
      </div>
    );
  }
  return (
    <div data-testid="chat-work">
      <button type="button" className="chat-fold-button no-drag" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChatIcon name="chevron" size={12} className="chat-chevron" />
        <span className="tabular-nums">{workedLine(row.tools, row.seconds)}</span>
      </button>
      <div className="fold" data-open={open || undefined} inert={!open}>
        <div><div className="chat-fold-list"><ToolList tools={row.tools} /></div></div>
      </div>
    </div>
  );
}

/**
 * A clock in words ("12s", "1m 05s") that ticks once a second on its own text, without rendering its parents. From
 * `since`, else from when it first showed. Under `after` seconds it shows nothing: "0s" says nothing yet. `prefix`
 * goes before the time once it shows (" for ").
 */
export function Clock({ since, after = 0, prefix = '' }: { since?: string | null | undefined; after?: number; prefix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    shown.current ??= new Date().toISOString();
    const from = since ?? shown.current;
    const tick = () => {
      const s = secondsSince(from, Date.now());
      if (ref.current) ref.current.textContent = s < after ? '' : `${prefix}${workingFor(s)}`;
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [since, after, prefix]);
  return <span ref={ref} className="tabular-nums" />;
}

/** Under this many seconds the working line says only "Working": a clock at 0s, 1s, 2s is noise. */
export const CLOCK_AFTER = 3;

/**
 * The agent at work, under its log: "Working", then "Working for 12s" from 3 s, in spirit, and Stop beside it when the
 * surface can stop it. `children` replaces the words (a surface that says who is working).
 */
export function WorkingLine({ since, onStop, stopping, testid, title, children }: {
  since?: string | null | undefined; onStop?: (() => void) | undefined; stopping?: boolean | undefined; testid?: string; title?: string | undefined; children?: ReactNode;
}) {
  return (
    <div className="chat-working" title={title} data-testid={testid}>
      <Working className="text-[13px]">{stopping ? 'Stopping…' : children ?? <>Working<Clock since={since} after={CLOCK_AFTER} prefix=" for " /></>}</Working>
      {onStop ? (
        <button type="button" className="chat-stop no-drag" onClick={onStop} disabled={stopping} title="Stop (Esc)" data-testid="chat-stop">
          <ChatIcon name="stop" size={12} />Stop
        </button>
      ) : null}
    </div>
  );
}
