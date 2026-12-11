import assert from 'node:assert/strict';
import test from 'node:test';
import { createUpdateNotificationTracker, NO_NOTICES, readNoticeState } from '../app/main/update-notifications.logic.ts';
import { noticeKey, settingsUpdateDot, updateNotice } from '../app/renderer/shell/update.logic.ts';
import type { AppRelease, AppUpdatePhase, AppUpdateView } from '../src/app-updates.ts';

// After Serra's tests/app-update-notifications.test.ts.

const release = (version = '0.1.0-alpha.2'): AppRelease => ({
  version, prerelease: version.includes('-'), notes: '', publishedAt: null, url: 'u',
  dmg: { name: `Skiller-${version}-arm64.dmg`, url: 'u', size: 90_000_000 }, sums: { url: 'u' },
});
const view = (phase: AppUpdatePhase): AppUpdateView => ({ ...phase, current: '0.1.0-alpha.1', updatedFrom: null });
const out = (version = '0.1.0-alpha.2'): AppUpdateView => view({ state: 'available', release: release(version), checkedAt: 'now' });
const ready = (version = '0.1.0-alpha.2', install: Extract<AppUpdatePhase, { state: 'ready' }>['install'] = { kind: 'replace' }): AppUpdateView =>
  view({ state: 'ready', release: release(version), install });

test('a desktop notification tells each release once, only while the window is away, and again when it is ready', () => {
  let saved: string | null = null;
  const tracker = createUpdateNotificationTracker({ getNotified: () => saved, setNotified: (version) => { saved = version; } });
  const away = { windowFocused: false };

  assert.equal(tracker.onUpdate(view({ state: 'idle' }), away), null);
  assert.equal(tracker.onUpdate(view({ state: 'checking' }), away), null);
  assert.equal(tracker.onUpdate(view({ state: 'up-to-date', checkedAt: 'now' }), away), null);

  // A focused window leaves it to the sidebar card, and saves nothing, so leaving the window later still tells.
  assert.equal(tracker.onUpdate(out(), { windowFocused: true }), null);
  assert.equal(saved, null);

  assert.deepEqual(tracker.onUpdate(out(), away), {
    kind: 'available', version: '0.1.0-alpha.2', title: 'Skiller 0.1.0-alpha.2 is out', body: 'Click to open Settings and download it.',
  });
  assert.equal(saved, '0.1.0-alpha.2');
  // The check every 6 hours finds the same release: silent.
  assert.equal(tracker.onUpdate(out(), away), null);
  // So is a new launch that reads the saved version.
  const relaunched = createUpdateNotificationTracker({ getNotified: () => saved, setNotified: (version) => { saved = version; } });
  assert.equal(relaunched.onUpdate(out(), away), null);

  assert.equal(tracker.onUpdate(out('0.1.0-alpha.3'), away)?.title, 'Skiller 0.1.0-alpha.3 is out', 'a newer release tells again');
  assert.equal(saved, '0.1.0-alpha.3');

  assert.equal(tracker.onUpdate(ready('0.1.0-alpha.3'), { windowFocused: true }), null);
  assert.deepEqual(tracker.onUpdate(ready('0.1.0-alpha.3'), away), {
    kind: 'ready', version: '0.1.0-alpha.3', title: 'Skiller 0.1.0-alpha.3 is ready', body: 'Click to open Settings and restart.',
  });
  assert.equal(tracker.onUpdate(ready('0.1.0-alpha.3'), away), null);
  assert.equal(
    tracker.onUpdate(ready('0.1.0-alpha.4', { kind: 'installer', reason: 'Skiller is running from its disk image.', folder: 'Applications' }), away)?.body,
    'Click to open Settings and install it.',
  );
});

test('the saved notice state reads back, and anything else reads as nothing saved', () => {
  assert.deepEqual(readNoticeState({ notified: '0.1.0-alpha.2', dismissed: 'available:0.1.0-alpha.2' }), { notified: '0.1.0-alpha.2', dismissed: 'available:0.1.0-alpha.2' });
  assert.deepEqual(readNoticeState({ notified: 3 }), NO_NOTICES);
  assert.deepEqual(readNoticeState(null), NO_NOTICES);
  assert.deepEqual(readNoticeState('x'), NO_NOTICES);
});

test('the sidebar card says a newer Skiller is out, then ready, and stays dismissed for that release and state', () => {
  const here = { dismissed: null, onSettings: false };
  assert.deepEqual(updateNotice(out(), here), { title: 'Skiller 0.1.0-alpha.2 is out', action: { kind: 'download', label: 'Download' }, dismissible: true });
  assert.deepEqual(updateNotice(ready(), here), { title: 'Skiller 0.1.0-alpha.2 is ready', action: { kind: 'install', label: 'Restart to update' }, dismissible: true });
  const downloading = updateNotice(view({ state: 'downloading', release: release(), received: 45_000_000, total: 90_000_000 }), here);
  assert.deepEqual(downloading, { title: 'Skiller 0.1.0-alpha.2', line: 'Downloading 45 MB of 90 MB', action: { kind: 'cancel', label: 'Cancel' }, dismissible: false });
  const byHand = updateNotice(ready('0.1.0-alpha.2', { kind: 'installer', reason: 'Skiller is running from its disk image.', folder: 'Applications' }), here);
  assert.equal(byHand?.line, 'Skiller is running from its disk image. Drag it to Applications.');
  assert.equal(byHand?.action?.kind, 'openInstaller');
  assert.equal(updateNotice(view({ state: 'error', stage: 'download', message: 'The download stopped.', release: release() }), here)?.title, 'Update failed');

  // Quiet states have no card: nothing needs you.
  for (const phase of [{ state: 'idle' }, { state: 'checking' }, { state: 'up-to-date', checkedAt: 'now' }, { state: 'error', stage: 'check', message: 'offline' }] as AppUpdatePhase[]) {
    assert.equal(updateNotice(view(phase), here), null, phase.state);
  }

  // Dismissed: gone for that release in that state; a finished download, or a newer release, shows it again.
  assert.equal(noticeKey(out()), 'available:0.1.0-alpha.2');
  assert.equal(updateNotice(out(), { dismissed: noticeKey(out()), onSettings: false }), null);
  assert.equal(updateNotice(ready(), { dismissed: noticeKey(out()), onSettings: false })?.title, 'Skiller 0.1.0-alpha.2 is ready');
  assert.equal(updateNotice(out('0.1.0-alpha.3'), { dismissed: noticeKey(out()), onSettings: false })?.title, 'Skiller 0.1.0-alpha.3 is out');
  assert.equal(noticeKey(view({ state: 'idle' })), null);

  // Settings › General shows the full row, so no card there.
  assert.equal(updateNotice(out(), { dismissed: null, onSettings: true }), null);
});

test('Settings carries a dot while a newer Skiller is out or ready', () => {
  assert.equal(settingsUpdateDot(out()), 'Update available');
  assert.equal(settingsUpdateDot(ready()), 'Update ready');
  assert.equal(settingsUpdateDot(view({ state: 'up-to-date', checkedAt: 'now' })), null);
  assert.equal(settingsUpdateDot(undefined), null);
});
