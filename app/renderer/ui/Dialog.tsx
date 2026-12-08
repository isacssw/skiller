import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './cx.ts';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * A modal sheet: a panel over the dimmed app. Escape and a click outside close it. Focus moves in on open, Tab stays
 * inside, and focus returns to what opened it on close. `full`: most of the window, for reading a long diff. `footer`:
 * stays below the body, which scrolls on its own; while there is more to read the body fades at its bottom edge and a
 * "More below ↓" bar sits just above the footer, which scrolls on. Whether there is more is measured again whenever the
 * body or its content changes size or changes at all (a summary that loads after the dialog opens, a section opened).
 */
export function Dialog({ label, onClose, children, wide, full, footer }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean; full?: boolean; footer?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 2);
    check();
    el.addEventListener('scroll', check);
    const resized = new ResizeObserver(check);
    resized.observe(el);
    if (content.current) resized.observe(content.current);
    const changed = new MutationObserver(check);
    if (content.current) changed.observe(content.current, { childList: true, subtree: true, characterData: true, attributes: true });
    window.addEventListener('resize', check);
    return () => { el.removeEventListener('scroll', check); resized.disconnect(); changed.disconnect(); window.removeEventListener('resize', check); };
  }, []);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const el = box.current;
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return; }
      const el = box.current;
      if (e.key !== 'Tab' || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={cx('fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-black/70', full ? 'py-8' : 'py-16')} data-scrim onMouseDown={onClose}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={cx('no-drag rounded-2xl border border-line-strong bg-panel shadow-2xl shadow-black outline-none', footer ? 'flex flex-col overflow-hidden' : 'overflow-auto p-6', full ? 'max-h-[calc(100vh-4rem)] w-[min(1200px,calc(100vw-4rem))]' : 'max-h-[calc(100vh-8rem)]', !full && (wide ? 'w-[760px]' : 'w-[640px]'))}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {footer ? (
          <>
            <div ref={body} className="min-h-0 flex-1 overflow-auto px-6 pt-6" data-testid="dialog-body">
              <div ref={content}>{children}</div>
              {/* The fade sits over the body's last lines while more is below; scrolled to the end, it covers only this padding. */}
              <div className={cx('pointer-events-none sticky bottom-0 -mx-6 mt-2 h-8', more && 'bg-linear-to-t from-panel to-transparent')} />
            </div>
            {more ? (
              <button type="button" tabIndex={-1} data-testid="dialog-more" className="no-drag flex h-8 shrink-0 items-center justify-center gap-1 border-t border-line bg-ink text-xs font-medium text-bone hover:bg-ink-hot"
                onClick={() => body.current?.scrollBy({ top: body.current.clientHeight * 0.8, behavior: 'smooth' })}>More below ↓</button>
            ) : null}
            <div className="shrink-0 border-t border-line px-6 py-4">{footer}</div>
          </>
        ) : children}
      </div>
    </div>
  );
}
