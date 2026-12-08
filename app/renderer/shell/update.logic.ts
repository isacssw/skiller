// What the sidebar's update row says for each updater state, and which button it offers. Pure, so tests import it.
import type { AppUpdateView } from '../../../src/app-updates.ts';

export type UpdateAction = 'check' | 'download' | 'cancel' | 'install' | 'openInstaller';

export interface UpdateRow {
  /** One short line under the version. */
  line: string;
  /** `blood` when there is something to do; `quiet` otherwise. */
  tone: 'quiet' | 'blood';
  action?: { kind: UpdateAction; label: string };
}

const mb = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

export function updateRow(view: AppUpdateView): UpdateRow {
  switch (view.state) {
    case 'unavailable': return { line: view.reason, tone: 'quiet' };
    case 'idle': return { line: view.updatedFrom ? `Updated from ${view.updatedFrom}.` : 'Updates on.', tone: 'quiet', action: { kind: 'check', label: 'Check for updates' } };
    case 'checking': return { line: 'Checking…', tone: 'quiet' };
    case 'up-to-date': return { line: 'Up to date.', tone: 'quiet', action: { kind: 'check', label: 'Check again' } };
    case 'available': return { line: `${view.release.version} is out.`, tone: 'blood', action: { kind: 'download', label: 'Download' } };
    case 'no-build': return { line: `${view.version} has no build for this Mac.`, tone: 'quiet', action: { kind: 'check', label: 'Check again' } };
    case 'downloading': return {
      line: view.total ? `Downloading ${mb(view.received)} of ${mb(view.total)}` : `Downloading ${mb(view.received)}`,
      tone: 'quiet',
      action: { kind: 'cancel', label: 'Cancel' },
    };
    case 'verifying': return { line: 'Checking the download…', tone: 'quiet' };
    case 'ready': return view.install.kind === 'replace'
      ? { line: `${view.release.version} is ready.`, tone: 'blood', action: { kind: 'install', label: 'Restart to update' } }
      : { line: `${view.install.reason} Drag it to ${view.install.folder}.`, tone: 'blood', action: { kind: 'openInstaller', label: 'Open installer' } };
    case 'installing': return { line: `Installing ${view.release.version}…`, tone: 'quiet' };
    case 'error': return {
      line: view.message,
      tone: view.stage === 'check' ? 'quiet' : 'blood',
      action: view.release && view.stage !== 'install' && view.stage !== 'check' ? { kind: 'download', label: 'Try again' } : { kind: 'check', label: 'Check again' },
    };
  }
}
