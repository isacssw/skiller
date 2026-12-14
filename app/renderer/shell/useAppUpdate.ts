import { useEffect, useState } from 'react';
import type { AppUpdateView } from '../../../src/app-updates.ts';
import { bridge } from '../bridge.ts';

/** The updater's state, live: read once, then each change main pushes. */
export function useAppUpdate(): [AppUpdateView | undefined, (view: AppUpdateView) => void] {
  const [view, setView] = useState<AppUpdateView>();
  useEffect(() => {
    const updates = bridge().appUpdate;
    let pushed = false;
    const unsubscribe = updates.subscribe((next) => { pushed = true; setView(next); });
    // A push that lands before this first answer is newer, so the answer is dropped.
    void updates.view().then((first) => { if (!pushed) setView(first); });
    return unsubscribe;
  }, []);
  return [view, setView];
}
