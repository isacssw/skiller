// Electron main process: one window, the engine behind one IPC channel (router.ts), and the in-app updater.
// SKILLER_HOME points the scan at another home folder (tests and verify drives use a fake one).
// `--smoke` opens the window, waits for the first scan to show, then quits: 0 when it showed, 1 otherwise (CI).
// macOS and Linux (an AppImage): the platform differences are the window frame, the updater's file and its swap.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, nativeImage, net, Notification, shell } from 'electron';
import { localFeed, releasesUrl, type AppUpdateView } from '../../src/app-updates.ts';
import { detectApps, openCommand } from '../../src/engine/editors.logic.ts';
import { createEngine } from '../../src/engine/index.ts';
import { opensInBrowser } from '../../src/links.ts';
import { homeTrashHost, type Host } from '../../src/engine/ops.ts';
import { writeJsonAtomic } from '../../src/engine/store.ts';
import { CHANNELS } from '../bridge.ts';
import { createAppUpdater } from './app-updater.ts';
import { appImageEnvFixes } from './appimage-env.logic.ts';
import { registerApi } from './router.ts';
import { createUpdateNotificationTracker, NO_NOTICES, readNoticeState, type UpdateNoticeState } from './update-notifications.logic.ts';

const outDir = fileURLToPath(new URL('..', import.meta.url));
/** assets/brand sits beside app/ in the checkout and in the packaged app folder (electron-builder.yml `files`). */
const iconPath = fileURLToPath(new URL('../../../assets/brand/icon.png', import.meta.url));
const home = process.env.SKILLER_HOME || homedir();
const mac = process.platform === 'darwin';
/** The AppImage file Skiller was started from (its runtime sets `APPIMAGE`): what an update replaces on Linux. */
const appImageFile = process.platform === 'linux' ? process.env.APPIMAGE || null : null;
// Started as a Linux AppImage, drop the image's own folders that `AppRun` put in the search paths before anything is
// spawned (appimage-env.logic.ts). Nothing to do anywhere else.
if (process.platform === 'linux') {
  for (const [name, value] of Object.entries(appImageEnvFixes(process.env))) {
    if (value === null) delete process.env[name];
    else process.env[name] = value;
  }
}
const smoke = process.argv.includes('--smoke');
if (smoke) app.setPath('userData', mkdtempSync(join(tmpdir(), 'skiller-smoke-')));

/**
 * The engine's host. On your real home: the macOS Trash, and the apps on this Mac to open a folder in (editors.logic.ts).
 * On a fake home (SKILLER_HOME, tests and drives): `<home>/.Trash`, and SKILLER_EDITORS (`cursor,vscode`) names the
 * apps instead of looking. SKILLER_OPEN_STUB names a file that records `<app id>\t<folder>` for each folder the app
 * would open, instead of opening it (verify drives).
 */
// The account's own home from the user database: drives also set HOME to the fake one.
const fakeHome = Boolean(process.env.SKILLER_HOME) && process.env.SKILLER_HOME !== userInfo().homedir;
const openStub = process.env.SKILLER_OPEN_STUB;
/** Each app's icon as a data URL, by its path: read once. */
const appIcons = new Map<string, string | null>();
const iconOf = async (path: string | null): Promise<string | null> => {
  if (!path) return null;
  if (!appIcons.has(path)) appIcons.set(path, await app.getFileIcon(path, { size: 'small' }).then((i) => (i.isEmpty() ? null : i.toDataURL()), () => null));
  return appIcons.get(path) ?? null;
};
const APPS_TTL_MS = 60_000;
let appsCache: { value: Awaited<ReturnType<Host['apps']>>; expiresAt: number } | null = null;
let appsInFlight: Promise<Awaited<ReturnType<Host['apps']>>> | null = null;
const host: Host = {
  trash: fakeHome ? homeTrashHost(home).trash : (path) => shell.trashItem(path),
  apps: async () => {
    const now = Date.now();
    if (appsCache && now < appsCache.expiresAt) return appsCache.value;
    if (!appsInFlight) {
      appsInFlight = (async () => {
        const found = detectApps({ platform: process.platform, userHome: userInfo().homedir, exists: existsSync, stub: fakeHome ? process.env.SKILLER_EDITORS : undefined });
        const value = await Promise.all(found.map(async (a) => ({ ...a, icon: await iconOf(a.path) })));
        appsCache = { value, expiresAt: Date.now() + APPS_TTL_MS };
        return value;
      })().finally(() => { appsInFlight = null; });
    }
    return appsInFlight;
  },
  open: async (target, path) => {
    if (openStub) { appendFileSync(openStub, `${target.id}\t${path}\n`); return; }
    const command = openCommand(target, path);
    if (command) {
      await new Promise<void>((done, fail) => { execFile(command.file, command.args, (error) => (error ? fail(new Error(`Couldn't open ${target.name}.`)) : done())); });
      return;
    }
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
  },
};
/** The eval fixture repositories, beside app/ in the checkout and in the packaged app folder (electron-builder.yml `files`). */
const fixturesDir = fileURLToPath(new URL('../../../fixtures', import.meta.url));
const engine = createEngine({ home, host, fixturesDir, log: (line) => console.log(`[skiller] ${line}`) });
registerApi(ipcMain, engine);

const feed = localFeed(process.env.SKILLER_UPDATES_FEED);

let window: BrowserWindow | null = null;

// Update notices: what was told and dismissed, in the app's own userData folder (not ~/.skiller), so a check every
// 6 hours never repeats a notification and a dismissed card stays dismissed.
const noticesPath = join(app.getPath('userData'), 'update-notices.json');
const readNotices = (): UpdateNoticeState => {
  try { return readNoticeState(JSON.parse(readFileSync(noticesPath, 'utf8'))); } catch { return NO_NOTICES; }
};
const saveNotices = (patch: Partial<UpdateNoticeState>): void => {
  try { writeJsonAtomic(noticesPath, { ...readNotices(), ...patch }); } catch (error) { console.error('[skiller] could not save update notices:', error); }
};
const notifier = createUpdateNotificationTracker({ getNotified: () => readNotices().notified, setNotified: (version) => saveNotices({ notified: version }) });
const windowFocused = (): boolean => Boolean(window && !window.isDestroyed() && window.isVisible() && window.isFocused());
/** Brings the window up on Settings › General, where About shows the update. */
const openUpdates = (): void => {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  window.webContents.send(CHANNELS.updateOpen);
};
// Electron drops a notification that nothing references before it's clicked.
const shown = new Set<Notification>();
const notify = (view: AppUpdateView): void => {
  const plan = notifier.onUpdate(view, { windowFocused: windowFocused() });
  if (!plan || !Notification.isSupported()) return;
  const notification = new Notification({ title: plan.title, body: plan.body });
  const done = (): void => { shown.delete(notification); };
  notification.on('click', () => { done(); openUpdates(); });
  notification.on('close', done);
  notification.on('failed', (_event, error) => { done(); console.error('[skiller] could not show an update notification:', error); });
  shown.add(notification);
  notification.show();
};

const pushUpdate = (view: AppUpdateView): void => {
  if (!smoke) notify(view);
  if (window && !window.isDestroyed()) window.webContents.send(CHANNELS.updateChanged, view);
};

const updater = createAppUpdater({
  current: app.getVersion(),
  arch: process.arch,
  platform: process.platform,
  unavailable: smoke ? 'Updates are off in the smoke test.' : app.isPackaged || feed ? null : 'Running from source. Pull the repository to update.',
  dir: join(app.getPath('userData'), 'updates'),
  // Electron's net follows the system's proxy settings. Files it writes carry no quarantine flag.
  fetch: (url, init) => net.fetch(url, init),
  feedUrl: releasesUrl({ SKILLER_UPDATES_FEED: feed }),
  // The running Skiller.app: `.../Skiller.app/Contents/MacOS/Skiller`, three folders up. On Linux, the AppImage file
  // (null when not started from one: the update is then shown in the file manager to move by hand).
  bundlePath: !app.isPackaged ? null : process.platform === 'linux' ? appImageFile : join(app.getPath('exe'), '../../..'),
  relaunchArgs: process.argv.slice(1),
  quit: () => app.quit(),
  openPath: async (path) => { const error = await shell.openPath(path); if (error) throw new Error(error); },
  reveal: (path) => shell.showItemInFolder(path),
  push: pushUpdate,
  log: (line) => console.log(`[skiller] app update: ${line}`),
});

ipcMain.handle(CHANNELS.updateView, () => updater.view());
ipcMain.handle(CHANNELS.updateCheck, () => updater.check());
ipcMain.handle(CHANNELS.updateDownload, () => updater.download());
ipcMain.handle(CHANNELS.updateCancel, () => updater.cancel());
ipcMain.handle(CHANNELS.updateInstall, () => updater.install());
ipcMain.handle(CHANNELS.updateOpenInstaller, () => updater.openInstaller());
ipcMain.handle(CHANNELS.updateDismissed, () => readNotices().dismissed);
ipcMain.handle(CHANNELS.updateDismiss, (_event, key: unknown) => { if (typeof key === 'string') saveNotices({ dismissed: key }); });

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Skiller',
    icon: iconPath,
    backgroundColor: '#000000',
    // macOS: the traffic lights sit over the sidebar. Linux keeps the desktop's own frame and title bar (a hidden one
    // would leave no window controls), and its menu bar shows only on Alt.
    ...(mac ? { titleBarStyle: 'hiddenInset' as const } : { autoHideMenuBar: true }),
    webPreferences: { preload: join(outDir, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.webContents.once('did-finish-load', () => updater.started());
  // A T3 Code thread or a page of Skiller's docs opens in the browser; nothing else leaves the window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (opensInBrowser(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // The window never leaves Skiller's own page: a dropped file or a plain link goes nowhere, or to the browser.
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (opensInBrowser(url)) void shell.openExternal(url);
  });
  void win.loadFile(join(outDir, 'renderer/index.html'));
  return win;
}

/** Waits for Skills (the first scan) to render, or the first-launch tour on a home Skiller hasn't used; fails after a minute. */
async function runSmoke(win: BrowserWindow): Promise<void> {
  const shown = await win.webContents.executeJavaScript(`new Promise((resolve) => {
    const started = Date.now();
    const look = () => document.querySelector('table[aria-label="Skills"], [data-testid="skills-empty"], [data-testid="tour"]') ? resolve(true)
      : Date.now() - started > 60000 ? resolve(false) : setTimeout(look, 100);
    look();
  })`) as unknown;
  console.log(shown === true ? 'smoke: ok, Skills (or the tour) rendered' : 'smoke: FAIL, neither Skills nor the tour rendered');
  // On Linux, how the AppImage ran: from its FUSE mount (APPDIR under /tmp/.mount_*) or extracted, and whether its
  // AppRun turned Chromium's sandbox off (it adds --no-sandbox where unprivileged user namespaces are blocked).
  if (process.platform === 'linux') {
    const sandbox = process.argv.includes('--no-sandbox') ? 'off (--no-sandbox)' : 'on';
    console.log(`smoke linux: APPIMAGE ${process.env.APPIMAGE ?? '(none)'}, APPDIR ${process.env.APPDIR ?? '(none)'}, sandbox ${sandbox}`);
  }
  app.exit(shown === true ? 0 : 1);
}

app.setName('Skiller');
void app.whenReady().then(() => {
  // The packaged app takes its Dock icon from icon.icns; a copy run from source would show Electron's.
  if (!app.isPackaged && mac) app.dock?.setIcon(nativeImage.createFromPath(iconPath));
  window = createWindow();
  // The team server's event stream, when this Mac is paired: started after the window so startup isn't delayed.
  engine.followTeam(() => {
    if (window && !window.isDestroyed()) window.webContents.send(CHANNELS.teamChanged);
  });
  if (smoke) {
    window.webContents.once('did-finish-load', () => { void runSmoke(window!); });
    return;
  }
  // Look for a new release 15 seconds after launch, then every 6 hours. Nothing downloads without a click.
  const check = (): void => { void updater.check(); };
  setTimeout(() => { check(); setInterval(check, 6 * 60 * 60_000); }, 15_000);
});
app.on('window-all-closed', () => app.quit());
// Before quitting, stop the drafting agents and any run (its finished trials stay, marked as cut off by the quit).
let closing = false;
app.on('before-quit', (event) => {
  if (closing) return;
  closing = true;
  event.preventDefault();
  void Promise.race([engine.close(), new Promise((resolve) => { setTimeout(resolve, 5_000); })]).finally(() => app.quit());
});
