import { useMemo, useState } from 'react';
import { Input, cx } from '../ui/index.ts';
import { rankJump, type JumpItem } from './quickjump.logic.ts';
import type { Target } from './nav.logic.ts';

/** ⌘K: type, arrow to a result, Enter to go, Escape to close. */
export function QuickJump({ items, onGo, onClose }: { items: JumpItem[]; onGo: (target: Target) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => rankJump(items, query), [items, query]);
  const go = (item: JumpItem | undefined) => { if (item) { onGo(item.target); onClose(); } };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-void/70 pt-32" onMouseDown={onClose}>
      <div role="dialog" aria-label="Quick jump" aria-modal="true" className="w-[520px] rounded-xl border border-line bg-void p-3" onMouseDown={(e) => e.stopPropagation()}>
        <Input
          autoFocus
          aria-label="Jump to"
          placeholder="Jump to a skill, workflow or screen…"
          className="w-full"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Enter') go(results[active]);
          }}
        />
        <ul role="listbox" aria-label="Results" className="mt-2 max-h-96 overflow-auto">
          {results.map((item, i) => (
            <li
              key={item.id}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(item)}
              className={cx('flex cursor-pointer items-center justify-between rounded-xl px-3 py-1.5 text-sm', i === active ? 'bg-bone text-void' : 'text-fog')}
            >
              <span className="font-medium">{item.label}</span>
              <span className={cx('text-[11px] font-medium', i === active ? 'text-handle' : 'text-grave')}>{item.detail}</span>
            </li>
          ))}
          {results.length === 0 ? <li className="px-3 py-2 text-sm text-grave">Nothing by that name.</li> : null}
        </ul>
      </div>
    </div>
  );
}
