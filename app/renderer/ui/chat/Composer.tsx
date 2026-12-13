import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../cx.ts';
import { ChatIcon } from './ChatIcon.tsx';
import { composerKey } from './chat.logic.ts';

/**
 * Where you write to the agent: a rounded well that grows from one line to six (then scrolls), with a round send
 * arrow inside it. Enter sends, Shift+Enter breaks a line (never mid-IME); Esc on an empty composer stops the agent
 * when `onStop` is given. While `busy` with `onStop`, the send arrow turns into Stop in place: one button, never a
 * dead grey arrow beside a second Stop.
 */
export function Composer({ value, onChange, onSend, label, placeholder, sendLabel = 'Send', busy, onStop, autoFocus, hint = false, children, className, button = true, allowEmpty = false }: {
  value: string; onChange: (v: string) => void; onSend: () => void; label: string; placeholder?: string;
  /** The send button's accessible name. */
  sendLabel?: string;
  /** The agent is working, or the message is on its way: Send waits. */
  busy?: boolean | undefined;
  onStop?: (() => void) | undefined;
  autoFocus?: boolean;
  /** The bare keys under the well (off by default: the arrow and Enter say enough). */
  hint?: boolean;
  /** Beside the hint, on the right (a link, a Cancel). */
  children?: ReactNode;
  className?: string;
  /** False: no send arrow in the well, where the surface has its own button for it (a dialog's footer). */
  button?: boolean;
  /** Enter sends even when empty (a goal that is optional). */
  allowEmpty?: boolean;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  // After a stop, a quick second press can't land on Send.
  const [guarded, setGuarded] = useState(false);
  const empty = !allowEmpty && !value.trim();
  const canSend = !busy && !guarded;
  const stop = onStop ? () => { setGuarded(true); setTimeout(() => setGuarded(false), 500); onStop(); } : undefined;
  useEffect(() => { if (autoFocus) area.current?.focus(); }, [autoFocus]);
  return (
    <form className={cx('chat-composer', className)} onSubmit={(e) => { e.preventDefault(); if (!empty && canSend) onSend(); }}>
      <div className="chat-well">
        <textarea ref={area} rows={1} aria-label={label} placeholder={placeholder} value={value} className="chat-input no-drag"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            const act = composerKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing }, { empty, canStop: stop !== undefined && !value.trim(), canSend });
            if (act === 'send' || act === 'hold') e.preventDefault();
            if (act === 'send') onSend();
            if (act === 'stop') { e.preventDefault(); e.stopPropagation(); stop?.(); }
          }} />
        {button && busy && stop ? (
          <button type="button" className="chat-send no-drag" aria-label="Stop" title="Stop (Esc)" onClick={stop} data-testid="chat-stop">
            <ChatIcon name="stop" size={12} />
          </button>
        ) : button ? (
          <button type="submit" className="chat-send no-drag" aria-label={sendLabel} title={sendLabel} disabled={empty || !canSend}>
            <ChatIcon name="send" size={14} />
          </button>
        ) : null}
      </div>
      {hint || children ? (
        <div className="chat-hint">
          {hint ? <span className="truncate" aria-hidden>↵ · ⇧↵{stop ? ' · esc' : ''}</span> : null}
          {children ? <span className="ml-auto flex shrink-0 items-center gap-3">{children}</span> : null}
        </div>
      ) : null}
    </form>
  );
}
