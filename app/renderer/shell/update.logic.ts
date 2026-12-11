// What the sidebar's update row says for each updater state, and which button it offers. Pure, so tests import it.
import type { AppUpdateView } from '../../../src/app-updates.ts';
import { MAC, type PlatformWords } from '../ui/platform.logic.ts';

type UpdateAction = 'check' | 'download' | 'cancel' | 'install' | 'openInstaller';

export interface UpdateRow {
  /** One short line under the version. */
  line: string;
  /** `blood` when there is something to do; `quiet` otherwise. */
  tone: 'quiet' | 'blood';
  action?: { kind: UpdateAction; label: string };
}

const mb = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

export function updateRow(view: AppUpdateView, w: PlatformWords = MAC): UpdateRow {
  switch (view.state) {
    case 'unavailable': return { line: view.reason, tone: 'quiet' };
    case 'idle': return { line: view.updatedFrom ? `Updated from ${view.updatedFrom}.` : 'Updates on.', tone: 'quiet', action: { kind: 'check', label: 'Check for updates' } };
    case 'checking': return { line: 'Checking…', tone: 'quiet' };
    case 'up-to-date': return { line: 'Up to date.', tone: 'quiet', action: { kind: 'check', label: 'Check again' } };
    case 'available': return { line: `${view.release.version} is out.`, tone: 'blood', action: { kind: 'download', label: 'Download' } };
    case 'no-build': return { line: `${view.version} has no build for ${w.here}.`, tone: 'quiet', action: { kind: 'check', label: 'Check again' } };
    case 'downloading': return {
      line: view.total ? `Downloading ${mb(view.received)} of ${mb(view.total)}` : `Downloading ${mb(view.received)}`,
      tone: 'quiet',
      action: { kind: 'cancel', label: 'Cancel' },
    };
    case 'verifying': return { line: 'Checking the download…', tone: 'quiet' };
    case 'ready': return view.install.kind === 'replace'
      ? { line: `${view.release.version} is ready.`, tone: 'blood', action: { kind: 'install', label: 'Restart to update' } }
      : w.mac ? { line: `${view.install.reason} Drag it to ${view.install.folder}.`, tone: 'blood', action: { kind: 'openInstaller', label: 'Open installer' } }
      // Linux: the verified AppImage is shown in the file manager (opening it would start it), for the owner to move it.
      : { line: `${view.install.reason} Quit Skiller, then move the new AppImage ${view.install.folder ? `into ${view.install.folder}` : 'to where you keep Skiller'}, replacing the old one.`, tone: 'blood', action: { kind: 'openInstaller', label: 'Show download' } };
    case 'installing': return { line: `Installing ${view.release.version}…`, tone: 'quiet' };
    case 'error': return {
      line: view.message,
      tone: view.stage === 'check' ? 'quiet' : 'blood',
      action: view.release && view.stage !== 'install' && view.stage !== 'check' ? { kind: 'download', label: 'Try again' } : { kind: 'check', label: 'Check again' },
    };
  }
}

/** The card a dismissal hides: one release in one state, so a download that finishes shows the card again. */
export function noticeKey(view: AppUpdateView): string | null {
  return view.state === 'available' || view.state === 'ready' ? `${view.state}:${view.release.version}` : null;
}

export interface UpdateNotice {
  /** One short line: `Skiller 0.1.0-alpha.2 is out`. */
  title: string;
  /** A second line, only when the title isn't enough (progress, a hand install, an error). */
  line?: string;
  action?: UpdateRow['action'];
  /** Offers Dismiss; `noticeKey` names what it hides. */
  dismissible: boolean;
}

/**
 * The sidebar card: a newer Skiller that's out, downloading or ready, and a failed download. None on Settings, where
 * About shows the full row, nor once dismissed for that release and state.
 */
export function updateNotice(view: AppUpdateView, { dismissed, onSettings }: { dismissed: string | null; onSettings: boolean }, w: PlatformWords = MAC): UpdateNotice | null {
  if (onSettings) return null;
  const key = noticeKey(view);
  if (key && key === dismissed) return null;
  const row = updateRow(view, w);
  switch (view.state) {
    case 'available': return { title: `Skiller ${view.release.version} is out`, action: row.action, dismissible: true };
    case 'ready': return {
      title: `Skiller ${view.release.version} is ready`,
      ...(view.install.kind === 'replace' ? {} : { line: row.line }),
      action: row.action,
      dismissible: true,
    };
    case 'downloading':
    case 'verifying':
    case 'installing': return { title: `Skiller ${view.release.version}`, line: row.line, action: row.action, dismissible: false };
    case 'error': return row.tone === 'blood' ? { title: 'Update failed', line: row.line, action: row.action, dismissible: false } : null;
    case 'unavailable':
    case 'idle':
    case 'checking':
    case 'up-to-date':
    case 'no-build': return null;
  }
}

/** The dot on the sidebar's Settings while a newer Skiller waits there, and what it says to a screen reader. */
export function settingsUpdateDot(view: AppUpdateView | undefined): string | null {
  if (view?.state === 'available') return 'Update available';
  if (view?.state === 'ready') return 'Update ready';
  return null;
}
