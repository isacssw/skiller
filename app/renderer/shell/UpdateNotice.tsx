import { useEffect, useState } from 'react';
import type { AppUpdateView } from '../../../src/app-updates.ts';
import { bridge } from '../bridge.ts';
import { Button, Icon, WORDS } from '../ui/index.ts';
import { noticeKey, updateNotice } from './update.logic.ts';

/**
 * The sidebar card over the footer: a newer Skiller is out (Download), downloading, or ready (Restart to update).
 * Dismiss hides it for that release and state, across launches; Settings › General keeps the full row.
 */
export function UpdateNotice({ view, onView, onSettings }: { view: AppUpdateView | undefined; onView: (view: AppUpdateView) => void; onSettings: boolean }) {
  // undefined until read, so a dismissed card never flashes at launch.
  const [dismissed, setDismissed] = useState<string | null>();
  useEffect(() => { void bridge().appUpdate.dismissed().then(setDismissed, () => setDismissed(null)); }, []);
  if (!view || dismissed === undefined) return null;
  const notice = updateNotice(view, { dismissed, onSettings }, WORDS);
  if (!notice) return null;
  const { action } = notice;
  const dismiss = () => {
    const key = noticeKey(view);
    if (!key) return;
    setDismissed(key);
    void bridge().appUpdate.dismiss(key);
  };
  return (
    <section aria-label="Update notice" data-testid="update-notice" className="mb-2 rounded-lg border border-line bg-panel px-2.5 py-2">
      <div className="flex items-start gap-2">
        <span className="mt-[5px] size-1.5 shrink-0 rounded-full bg-blood" aria-hidden />
        <div className="min-w-0 flex-1 text-xs leading-snug text-bone">{notice.title}</div>
        {notice.dismissible ? (
          <button type="button" onClick={dismiss} aria-label="Dismiss" title="Dismiss" className="no-drag -mr-1 -mt-0.5 grid size-6 shrink-0 place-items-center rounded-md text-grave hover:bg-ink hover:text-bone">
            <Icon name="close" />
          </button>
        ) : null}
      </div>
      {notice.line ? <div className="mt-1 pl-3.5 text-xs leading-snug text-fog">{notice.line}</div> : null}
      {action ? (
        <Button size="sm" tone={notice.dismissible ? 'primary' : 'ghost'} className="ml-3.5 mt-2" onClick={() => { void bridge().appUpdate[action.kind]().then(onView); }}>
          {action.label}
        </Button>
      ) : null}
    </section>
  );
}
