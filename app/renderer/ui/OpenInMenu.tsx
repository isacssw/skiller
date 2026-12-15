import { Fragment, useEffect, useRef, useState } from 'react';
import type { EditorApp, EditorsView } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { arrowFocus } from './arrowKeys.ts';
import { Icon } from './Icon.tsx';
import { cx } from './cx.ts';
import { appGroups, appInitial } from './open-in.logic.ts';

let cachedEditors: EditorsView | undefined;
let inflightEditors: Promise<EditorsView> | undefined;
const editorListeners = new Set<(v: EditorsView) => void>();
let focusRefreshBound = false;

function fetchEditors(force = false): Promise<EditorsView> {
  if (!force && inflightEditors) return inflightEditors;
  const p = bridge().api.editors().then((v) => {
    cachedEditors = v;
    for (const fn of editorListeners) fn(v);
    return v;
  });
  inflightEditors = p;
  void p.finally(() => { if (inflightEditors === p) inflightEditors = undefined; });
  return p;
}

function bindFocusRefresh() {
  if (focusRefreshBound || typeof window === 'undefined') return;
  focusRefreshBound = true;
  window.addEventListener('focus', () => {
    if (cachedEditors !== undefined || editorListeners.size > 0) void fetchEditors(true).catch(() => {});
  });
}

function AppMark({ app }: { app: EditorApp }) {
  if (app.icon) return <img src={app.icon} alt="" aria-hidden className="size-4 shrink-0" />;
  return <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-[4px] bg-ink-hot text-[9px] font-semibold text-fog">{appInitial(app.name)}</span>;
}

/**
 * Open in: a split button. The left half opens in the app shown (the last used, else the first editor found, else
 * Finder); ▾ lists every app found on this Mac, editors first, then terminals, then Finder. Picking one opens in it and
 * makes it the one shown.
 */
export function OpenInMenu({ onOpen, quietMore = false }: {
  onOpen: (app: EditorApp) => void;
  /** ▾ (More apps) shows on hover or focus only: the app shown is the one you use. */
  quietMore?: boolean;
}) {
  const [view, setView] = useState<EditorsView | undefined>(cachedEditors);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    bindFocusRefresh();
    editorListeners.add(setView);
    if (cachedEditors) setView(cachedEditors);
    else void fetchEditors().catch(() => {});
    return () => { editorListeners.delete(setView); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); toggle.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  const chosen = view?.apps.find((a) => a.id === view.chosen);
  if (!view || !chosen) return null;
  const pick = (app: EditorApp) => {
    setOpen(false);
    const next = { ...view, chosen: app.id };
    cachedEditors = next;
    for (const fn of editorListeners) fn(next);
    onOpen(app);
  };
  const half = 'no-drag inline-flex h-7 items-center border border-line text-xs font-medium text-fog hover:bg-ink hover:text-bone';
  return (
    <div ref={root} className="group/open relative inline-flex" data-testid="open-in">
      <button type="button" className={cx(half, 'gap-1.5 pr-2.5 pl-2', quietMore && !open ? 'rounded-lg group-hover/open:rounded-r-none group-focus-within/open:rounded-r-none' : 'rounded-l-lg')} onClick={() => pick(chosen)}>
        <AppMark app={chosen} />Open in {chosen.name}
      </button>
      {/* Quiet: ▾ steps in on hover, or when Tab reaches the pair. */}
      <span className={quietMore && !open ? 'hidden group-focus-within/open:flex group-hover/open:flex' : 'flex'}>
        <button ref={toggle} type="button" aria-label="More apps" aria-haspopup="menu" aria-expanded={open} className={cx(half, '-ml-px rounded-r-lg px-1.5', open && 'bg-ink text-bone')} onClick={() => setOpen(!open)}>
          <Icon name="chevron-down" />
        </button>
      </span>
      {open ? (
        <div role="menu" aria-label="Open in" onKeyDown={(e) => arrowFocus(e, '[role="menuitem"]')}
          className="absolute top-8 left-0 z-20 w-52 rounded-xl border border-line-strong bg-panel p-1.5 shadow-2xl shadow-black">
          {appGroups(view.apps).map((group, i) => (
            <Fragment key={group[0]?.kind}>
              {i > 0 ? <div role="separator" className="my-1 h-px bg-line" /> : null}
              {group.map((app) => (
                <button key={app.id} type="button" role="menuitem" onClick={() => pick(app)} data-app={app.id}
                  className="no-drag flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-bone hover:bg-ink focus-visible:bg-ink focus-visible:outline-none">
                  <AppMark app={app} />
                  <span className="flex-1">{app.name}</span>
                  {app.id === chosen.id ? <Icon name="check" className="size-3.5 text-grave" /> : null}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}
