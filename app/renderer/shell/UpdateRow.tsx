import { useEffect, useState } from 'react';
import type { AppUpdateView } from '../../../src/app-updates.ts';
import { bridge } from '../bridge.ts';
import { Button, cx, WORDS } from '../ui/index.ts';
import { updateRow, type UpdateAction } from './update.logic.ts';

/**
 * The app's version and update state. In full in Settings; `compact` (the sidebar) shows only an update in flight or
 * one that needs you.
 */
export function UpdateRow({ compact = false }: { compact?: boolean }) {
  const [view, setView] = useState<AppUpdateView>();
  useEffect(() => {
    const updates = bridge().appUpdate;
    let pushed = false;
    const unsubscribe = updates.subscribe((next) => { pushed = true; setView(next); });
    // A push that lands before this first answer is newer, so the answer is dropped.
    void updates.view().then((first) => { if (!pushed) setView(first); });
    return unsubscribe;
  }, []);
  if (!view) return null;
  const row = updateRow(view, WORDS);
  const act = (kind: UpdateAction) => { void bridge().appUpdate[kind]().then(setView); };
  if (compact) {
    const busy = view.state === 'downloading' || view.state === 'verifying' || view.state === 'installing';
    if (row.tone !== 'blood' && !busy) return null;
    return (
      <div aria-label="App updates" className="mb-2 rounded-lg border border-line bg-panel px-2.5 py-2">
        <div className={cx('text-xs leading-snug', row.tone === 'blood' ? 'text-bone' : 'text-fog')}>{row.line}</div>
        {row.action ? <Button size="sm" tone={row.tone === 'blood' ? 'primary' : 'ghost'} className="mt-2" onClick={() => act(row.action!.kind)}>{row.action.label}</Button> : null}
      </div>
    );
  }
  return (
    <div aria-label="App updates" className="space-y-1.5">
      <div className="text-[13px] font-medium text-bone">Skiller {view.current}</div>
      <div className={cx('text-xs leading-snug', row.tone === 'blood' ? 'text-blood-hot' : 'text-grave')}>{row.line}</div>
      {row.action ? <Button size="sm" tone={row.tone === 'blood' ? 'primary' : 'ghost'} onClick={() => act(row.action!.kind)}>{row.action.label}</Button> : null}
    </div>
  );
}
