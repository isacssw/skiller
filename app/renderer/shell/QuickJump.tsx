import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon, WORDS, cx, type IconName } from '../ui/index.ts';
import { PLACE_KEY, type Target } from './nav.logic.ts';
import { jumpGroups, jumpMatch, rankJump, type JumpItem } from './quickjump.logic.ts';

/** A result's name with the letters you typed brought up. */
function Label({ text, query }: { text: string; query: string }) {
  const m = jumpMatch(text, query);
  if (!m) return <>{text}</>;
  return <>{text.slice(0, m[0])}<span className="match">{text.slice(m[0], m[1])}</span>{text.slice(m[1])}</>;
}

const ICON = (item: JumpItem): IconName => (item.kind === 'skill' ? 'skills' : item.target.screen === 'settings' ? 'settings' : item.target.screen === 'evals' ? 'evals' : item.target.screen === 'inbox' ? 'inbox' : 'skills');

/** ⌘K: a command palette. Type, arrow to a result, Enter to go, Escape to close. Places first, then skills. */
export function QuickJump({ items, onGo, onClose, instant = false }: { items: JumpItem[]; onGo: (target: Target) => void; onClose: () => void; /** Opened by ⌘K: no pop, it is just there. */ instant?: boolean }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => rankJump(items, query), [items, query]);
  const groups = useMemo(() => jumpGroups(results), [results]);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const go = (item: JumpItem | undefined) => { if (item) { onGo(item.target); onClose(); } };
  // The lit row stays in view as the arrows move it.
  useEffect(() => { list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <div className="scrim fixed inset-0 z-50 flex h-dvh items-start justify-center px-6 pt-[18vh]" data-scrim data-instant={instant || undefined} onMouseDown={onClose}>
      <div role="dialog" aria-label="Quick jump" aria-modal="true" className="no-drag w-[560px] max-w-full overflow-hidden rounded-2xl border border-line-strong bg-panel shadow-2xl shadow-black" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-12 items-center gap-2.5 border-b border-line px-4">
          <Icon name="search" className="shrink-0 text-grave" />
          <input
            autoFocus
            aria-label="Jump to"
            aria-controls={`${id}-list`}
            aria-activedescendant={results[active] ? `${id}-${active}` : undefined}
            placeholder="Jump to a skill or screen…"
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-bone placeholder:text-grave focus:outline-none"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === 'Enter') go(results[active]);
            }}
          />
          <kbd className="keycap shrink-0 rounded border border-line px-1.5 text-grave">esc</kbd>
        </div>
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Results" className="max-h-[min(24rem,50dvh)] overflow-auto p-1.5">
          {groups.map((g) => (
            <li key={g.title} role="presentation">
              <div aria-hidden className="px-2.5 pt-2 pb-1 text-xs font-medium text-grave">{g.title}</div>
              <ul role="presentation">
                {g.items.map(({ item, index }) => {
                  const on = index === active;
                  const key = item.kind === 'skill' ? undefined : PLACE_KEY[item.target.screen];
                  return (
                    <li
                      key={item.id}
                      id={`${id}-${index}`}
                      role="option"
                      aria-selected={on}
                      data-index={index}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => go(item)}
                      className={cx('relative flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13px]', on ? 'bg-ink-hot text-bone' : 'text-fog')}
                    >
                      {on ? <span aria-hidden className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-bone" /> : null}
                      <Icon name={ICON(item)} className={cx('shrink-0', on ? 'text-bone' : 'text-grave')} />
                      <span className="min-w-0 flex-1 truncate font-medium"><Label text={item.label} query={query} /></span>
                      {key ? <kbd className="keycap shrink-0 text-grave">{WORDS.mod}{key}</kbd> : null}
                      {on ? <span aria-hidden className="keycap shrink-0 text-grave">↵</span> : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {results.length === 0 ? <li role="presentation" className="px-2.5 py-6 text-center text-[13px] text-grave">Nothing by that name.</li> : null}
        </ul>
        <div aria-hidden className="flex h-8 items-center gap-4 border-t border-line px-4 text-xs text-grave">
          <span><span className="keycap text-fog">↑↓</span> move</span>
          <span><span className="keycap text-fog">↵</span> open</span>
          <span className="ml-auto"><span className="keycap text-fog">{WORDS.mod}K</span> close</span>
        </div>
      </div>
    </div>
  );
}
