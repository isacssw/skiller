// When the app tells the desktop about an update, after Serra's (app/main/update-notifications.logic.ts there): once per
// release when one is out or ready while the window isn't focused. The version told about is saved, so the check every
// 6 hours never repeats it; a focused window leaves it to the sidebar card. Pure: no Electron, so tests import it.
import type { AppUpdateView } from '../../src/app-updates.ts';
import { isRecord } from '../../src/lib/guards.ts';

interface UpdateNotification {
  kind: 'available' | 'ready';
  version: string;
  title: string;
  body: string;
}

/** What the app remembers about update notices (`update-notices.json` in the app's userData folder). */
export interface UpdateNoticeState {
  /** The last version a desktop notification said is out. */
  notified: string | null;
  /** The card dismissed last, as `noticeKey` names it. */
  dismissed: string | null;
}

export const NO_NOTICES: UpdateNoticeState = { notified: null, dismissed: null };

/** A saved `UpdateNoticeState`, or none when the file is missing or not one. */
export const readNoticeState = (value: unknown): UpdateNoticeState => {
  if (!isRecord(value)) return NO_NOTICES;
  const { notified, dismissed } = value;
  return {
    notified: typeof notified === 'string' ? notified : null,
    dismissed: typeof dismissed === 'string' ? dismissed : null,
  };
};

export interface UpdateNotificationTracker {
  onUpdate(view: AppUpdateView, context: { windowFocused: boolean }): UpdateNotification | null;
}

export const createUpdateNotificationTracker = ({ getNotified, setNotified }: {
  getNotified(): string | null;
  setNotified(version: string): void;
}): UpdateNotificationTracker => {
  // A download finishes while the app runs, so "ready" is told once per launch, not saved.
  let notifiedReady: string | null = null;
  return {
    onUpdate: (view, { windowFocused }) => {
      if (windowFocused) return null;
      if (view.state === 'available') {
        const { version } = view.release;
        if (getNotified() === version) return null;
        setNotified(version);
        return { kind: 'available', version, title: `Skiller ${version} is out`, body: 'Click to open Settings and download it.' };
      }
      if (view.state === 'ready') {
        const { version } = view.release;
        if (notifiedReady === version) return null;
        notifiedReady = version;
        return {
          kind: 'ready',
          version,
          title: `Skiller ${version} is ready`,
          body: view.install.kind === 'replace' ? 'Click to open Settings and restart.' : 'Click to open Settings and install it.',
        };
      }
      return null;
    },
  };
};
