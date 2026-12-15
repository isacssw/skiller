import { useRef, type KeyboardEvent } from 'react';
import { cx, DEFAULT_THEME, lessMotion, THEMES, themeVars, useTheme, type Theme, type ThemeId } from '../../ui/index.ts';

/**
 * The look: four themes side by side, each a small live picture of Skiller in its own colours (a skill row, a failed
 * check in blood, an agent at work in its spirit). A click changes the whole app at once, crossfading. One Tab stop;
 * the arrow keys move the choice, as a radio group does.
 */
export function ThemePicker() {
  const [current, setTheme] = useTheme();
  const row = useRef<HTMLDivElement>(null);
  // The choice asked for last, while its crossfade hasn't applied it yet: quick arrow presses step on from there.
  const intent = useRef<{ id: ThemeId; pending: number }>({ id: current, pending: 0 });
  const chosen = () => (intent.current.pending > 0 ? intent.current.id : current);
  const pick = (id: ThemeId) => {
    if (id === chosen()) return;
    intent.current = { id, pending: intent.current.pending + 1 };
    const swap = () => { intent.current.pending--; setTheme(id); };
    // The whole window crossfades to the new colours (View Transitions); with less motion it just changes.
    if (lessMotion() || !document.startViewTransition) swap();
    else document.startViewTransition(swap);
  };
  const onKey = (e: KeyboardEvent) => {
    const i = THEMES.findIndex((t) => t.id === chosen());
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = THEMES[(i + step + THEMES.length) % THEMES.length];
    if (!next) return;
    pick(next.id);
    row.current?.querySelector<HTMLElement>(`[data-theme-id="${next.id}"]`)?.focus();
  };
  return (
    // Its own container: four across only when its own column, not the whole card, has room for "Slasher default".
    <div className="@container/picker">
      <div ref={row} role="radiogroup" aria-label="Theme" onKeyDown={onKey} className="grid grid-cols-2 gap-3 @[34rem]/picker:grid-cols-4" data-testid="theme-picker">
        {THEMES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={t.id === current} tabIndex={t.id === current ? 0 : -1} data-theme-id={t.id} onClick={() => pick(t.id)}
            title={t.line}
            className={cx('no-drag group flex min-w-0 flex-col gap-2 rounded-xl border p-1.5 pb-2 text-left transition-colors', t.id === current ? 'border-bone bg-ink' : 'border-line hover:border-line-strong hover:bg-ink')}>
            <Swatch theme={t} />
            <span className="flex items-baseline gap-1.5 px-1">
              <span className="truncate text-[13px] font-medium text-bone">{t.name}</span>
              {t.id === DEFAULT_THEME ? <span className="text-[11px] text-grave">default</span> : null}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Skiller in miniature, in this theme's colours whatever the app wears: the canvas, a card with a row, blood, spirit. */
function Swatch({ theme }: { theme: Theme }) {
  return (
    <span aria-hidden style={themeVars(theme)} className="mood relative block h-[84px] overflow-hidden rounded-lg border border-line">
      <span className="absolute inset-y-0 left-0 w-[22%] border-r border-line">
        <span className="mt-2.5 ml-2 block h-1.5 w-1.5 rounded-[2px] bg-blood" />
        <span className="mx-1.5 mt-2.5 block h-2 rounded-[3px] bg-ink-hot" />
        <span className="mx-1.5 mt-1 block h-2 rounded-[3px]" />
      </span>
      <span className="absolute top-2.5 right-2 left-[28%] flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 rounded-md border border-line bg-panel px-1.5 py-1">
          <span className="h-1 w-8 rounded-full bg-bone" />
          <span className="rounded-full bg-blood-soft px-1 text-[6px] leading-[9px] font-semibold text-blood-hot">FAIL</span>
          <span className="ml-auto h-1 w-3 rounded-full bg-grave" />
        </span>
        <span className="flex items-center gap-1.5 rounded-md bg-ink px-1.5 py-1">
          <span className="h-1 w-10 rounded-full bg-fog" />
          <span className="ml-auto h-1 w-4 rounded-full bg-grave" />
        </span>
        <span className="flex items-center gap-1.5 px-1.5">
          {/* Still: in a preview at rest nothing is working, so the spirit dot doesn't breathe. */}
          <span className="size-1.5 rounded-full bg-spirit shadow-[0_0_0_2px_var(--color-spirit-soft)]" />
          <span className="h-1 w-9 rounded-full bg-spirit/70" />
          <span className="ml-auto h-2.5 w-7 rounded-[4px] bg-bone" />
        </span>
      </span>
    </span>
  );
}
