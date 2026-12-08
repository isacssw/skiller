// Skiller on Linux: which file a release offers each system, whether the AppImage can replace itself, the check of a
// downloaded AppImage, the Linux swap script run for real (on Linux only: it needs setsid and /proc), the AppImage's
// search paths, the window's words for each system, and evals turned off where there is no sandbox. Each Mac answer is
// shown unchanged beside the Linux one. Ported in part from Serra's tests/app-updates-linux.test.ts.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { appImageInstallPlan, createAppUpdater, installPlan, LINUX_SWAP_SCRIPT, stageAppImage, SWAP_SCRIPT } from '../app/main/app-updater.ts';
import { appImageEnvFixes } from '../app/main/appimage-env.logic.ts';
import { updateRow } from '../app/renderer/shell/update.logic.ts';
import { MAC, platformOf, platformWords } from '../app/renderer/ui/platform.logic.ts';
import { overviewSummary } from '../app/renderer/screens/overview/overview.logic.ts';
import { agentChoices, trialSetup } from '../app/renderer/screens/onboarding/onboarding.logic.ts';
import type { AgentSettingsView } from '../src/engine/types.ts';
import { assetFor, pickUpdate, type AppRelease, type AppUpdateView, type GithubRelease } from '../src/app-updates.ts';
import { createEngine } from '../src/engine/index.ts';
import { NO_SANDBOX, sandboxAvailable } from '../src/engine/evals/sandbox.ts';
import { HERE } from '../src/lib/platform.ts';
import { makeFixtureHome } from './fixture-home.ts';

const temp = (t: TestContext): string => {
  const dir = mkdtempSync(join(tmpdir(), 'skiller-linux-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const sha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const asset = (name: string) => ({ name, browser_download_url: `https://example.test/${name}`, size: 100 });

/** A release as the workflow publishes it: the Mac .dmg, both AppImages and one SHA256SUMS. */
const withLinux = (tag: string): GithubRelease => {
  const version = tag.slice(1);
  return {
    tag_name: tag, name: `Skiller ${tag}`, body: 'Notes', draft: false, prerelease: tag.includes('-'), published_at: '2026-12-08T10:00:00Z',
    html_url: `https://github.com/acme/skiller/releases/tag/${tag}`,
    assets: [asset(`Skiller-${version}-arm64.dmg`), asset(`Skiller-${version}-x86_64.AppImage`), asset(`Skiller-${version}-arm64.AppImage`), asset('SHA256SUMS')],
  };
};

// ---------------------------------------------------------------------------------------------------------------
// Which file each system gets
// ---------------------------------------------------------------------------------------------------------------

test('each system and architecture gets its own file from a release, and never another system\'s', () => {
  const { assets } = withLinux('v0.1.0-alpha.2');
  const name = (platform: string, arch: string) => assetFor(assets, platform, arch)?.name ?? null;
  assert.equal(name('darwin', 'arm64'), 'Skiller-0.1.0-alpha.2-arm64.dmg');
  assert.equal(name('darwin', 'x64'), null, 'no Intel .dmg in this release, and never an AppImage');
  assert.equal(name('linux', 'x64'), 'Skiller-0.1.0-alpha.2-x86_64.AppImage');
  assert.equal(name('linux', 'arm64'), 'Skiller-0.1.0-alpha.2-arm64.AppImage');
  assert.equal(name('linux', 'ia32'), null);
  assert.equal(name('win32', 'x64'), null);
  const macOnly = [asset('Skiller-0.1.0-alpha.2-arm64.dmg'), asset('SHA256SUMS')];
  assert.equal(assetFor(macOnly, 'linux', 'arm64'), null, 'a Mac-only release has no build for Linux');
});

test('a Linux arm64 app is offered the arm64 AppImage, never the Mac arm64 .dmg; a Mac picks the same .dmg as before', () => {
  const releases = [withLinux('v0.1.0-alpha.2')];
  const arm = pickUpdate(releases, { current: '0.1.0-alpha.1', arch: 'arm64', prereleases: true, platform: 'linux' });
  assert.ok(arm.kind === 'available' && arm.release.dmg.name === 'Skiller-0.1.0-alpha.2-arm64.AppImage');
  const x64 = pickUpdate(releases, { current: '0.1.0-alpha.1', arch: 'x64', prereleases: true, platform: 'linux' });
  assert.ok(x64.kind === 'available' && x64.release.dmg.name === 'Skiller-0.1.0-alpha.2-x86_64.AppImage');
  const mac = pickUpdate(releases, { current: '0.1.0-alpha.1', arch: 'arm64', prereleases: true });
  assert.ok(mac.kind === 'available' && mac.release.dmg.name === 'Skiller-0.1.0-alpha.2-arm64.dmg', 'platform left out is macOS');
  const macOnly = { ...withLinux('v0.1.0-alpha.2'), assets: [asset('Skiller-0.1.0-alpha.2-arm64.dmg'), asset('SHA256SUMS')] };
  assert.deepEqual(pickUpdate([macOnly], { current: '0.1.0-alpha.1', arch: 'x64', prereleases: true, platform: 'linux' }), {
    kind: 'no-build', version: '0.1.0-alpha.2', url: macOnly.html_url, reason: 'arch',
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Whether the AppImage can replace itself, and what the update row says
// ---------------------------------------------------------------------------------------------------------------

test('the AppImage replaces itself only when it and its folder are writable, and not without $APPIMAGE', () => {
  const file = '/home/you/Applications/Skiller-0.1.0-alpha.1-x86_64.AppImage';
  assert.deepEqual(appImageInstallPlan(file, () => true), { kind: 'replace' });
  const readOnly = { kind: 'installer', reason: "Skiller can't write to /home/you/Applications, so it can't replace itself.", folder: '/home/you/Applications' };
  assert.deepEqual(appImageInstallPlan(file, (path) => path !== '/home/you/Applications'), readOnly);
  assert.deepEqual(appImageInstallPlan(file, (path) => path !== file), readOnly);
  assert.deepEqual(appImageInstallPlan(null, () => true), { kind: 'installer', reason: "This copy of Skiller can't replace itself.", folder: '' });
  // The Mac's plan is unchanged.
  assert.deepEqual(installPlan('/Applications/Skiller.app', () => true), { kind: 'replace' });
});

const release: AppRelease = {
  version: '0.1.0-alpha.2', prerelease: true, notes: '', publishedAt: null, url: 'https://github.com/acme/skiller/releases/tag/v0.1.0-alpha.2',
  dmg: { name: 'Skiller-0.1.0-alpha.2-x86_64.AppImage', url: 'u', size: 1 }, sums: { url: 's' },
};
const ready = (install: Extract<AppUpdateView, { state: 'ready' }>['install']): AppUpdateView => ({ state: 'ready', release, install, current: '0.1.0-alpha.1', updatedFrom: null });

test('on Linux the update row offers to show the download, never a disk image, Applications or a drag; the Mac keeps its words', () => {
  const linux = platformWords('linux');
  const readOnly = updateRow(ready({ kind: 'installer', reason: "Skiller can't write to /opt/skiller, so it can't replace itself.", folder: '/opt/skiller' }), linux);
  assert.equal(readOnly.line, "Skiller can't write to /opt/skiller, so it can't replace itself. Quit Skiller, then move the new AppImage into /opt/skiller, replacing the old one.");
  assert.deepEqual(readOnly.action, { kind: 'openInstaller', label: 'Show download' });
  const noAppImage = updateRow(ready({ kind: 'installer', reason: "This copy of Skiller can't replace itself.", folder: '' }), linux);
  assert.equal(noAppImage.line, "This copy of Skiller can't replace itself. Quit Skiller, then move the new AppImage to where you keep Skiller, replacing the old one.");
  for (const row of [readOnly, noAppImage]) assert.doesNotMatch(row.line, /disk image|Applications|[Dd]rag|installer|\bMac\b|Finder/);
  assert.deepEqual(updateRow(ready({ kind: 'replace' }), linux).action, { kind: 'install', label: 'Restart to update' });
  assert.equal(updateRow({ state: 'no-build', version: '0.1.0-alpha.2', url: 'u', reason: 'arch', checkedAt: 'x', current: '0.1.0-alpha.1', updatedFrom: null }, linux).line, '0.1.0-alpha.2 has no build for this computer.');
  const mac = updateRow(ready({ kind: 'installer', reason: 'Skiller needs an administrator to replace itself in Applications.', folder: 'Applications' }));
  assert.equal(mac.line, 'Skiller needs an administrator to replace itself in Applications. Drag it to Applications.');
  assert.deepEqual(mac.action, { kind: 'openInstaller', label: 'Open installer' });
});

// ---------------------------------------------------------------------------------------------------------------
// Checking a downloaded AppImage, and the updater on Linux
// ---------------------------------------------------------------------------------------------------------------

/**
 * A stand-in AppImage: `--appimage-extract <path>` writes its package.json under `squashfs-root/` in the current folder,
 * as the AppImage runtime does; started otherwise, it runs `body`.
 */
const fakeAppImage = (pkg: object, body = 'exit 0'): string => `#!/bin/bash
if [ "\${1:-}" = "--appimage-extract" ]; then
  mkdir -p "squashfs-root/$(dirname "$2")"
  printf '%s' '${JSON.stringify(pkg)}' > "squashfs-root/$2"
  exit 0
fi
${body}
`;

test('a downloaded AppImage is made runnable, then read without starting it: another app or version is refused', async (t) => {
  const dir = temp(t);
  const file = join(dir, 'Skiller-0.1.0-alpha.2-x86_64.AppImage');
  writeFileSync(file, fakeAppImage({ name: 'skiller', version: '0.1.0-alpha.2' }, 'touch "$(dirname "$0")/it-ran"'), { mode: 0o600 });
  assert.equal(await stageAppImage(file, { version: '0.1.0-alpha.2' }, file), file);
  assert.equal(statSync(file).mode & 0o777, 0o755);
  assert.equal(existsSync(join(dir, 'it-ran')), false, 'only extracted, never started');
  await assert.rejects(stageAppImage(file, { version: '0.1.0-alpha.3' }, file), /^Error: The AppImage holds version 0\.1\.0-alpha\.2, not 0\.1\.0-alpha\.3\.$/);
  writeFileSync(file, fakeAppImage({ name: 'other', version: '0.1.0-alpha.2' }));
  await assert.rejects(stageAppImage(file, { version: '0.1.0-alpha.2' }, file), /The AppImage holds other, not Skiller\./);
  writeFileSync(file, '#!/bin/bash\nexit 0\n');
  await assert.rejects(stageAppImage(file, { version: '0.1.0-alpha.2' }, file), /no readable resources\/app\/package\.json/);
  writeFileSync(file, '#!/bin/bash\necho "not an AppImage" >&2\nexit 1\n');
  await assert.rejects(stageAppImage(file, { version: '0.1.0-alpha.2' }, file), /The AppImage couldn't be read: not an AppImage/);
});

/** A local HTTP server: `routes` maps a path to its body. */
const serve = async (t: TestContext, routes: Record<string, string>): Promise<string> => {
  const server = createServer((request, response) => {
    const route = routes[request.url ?? ''];
    if (route === undefined) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-length': Buffer.byteLength(route) });
    response.end(route);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const address = server.address();
  return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
};

test('on Linux: check, download, verify the AppImage and restart: the Linux swap script gets the AppImage to swap in', async (t) => {
  const dir = temp(t);
  const name = 'Skiller-0.1.0-alpha.2-x86_64.AppImage';
  const good = fakeAppImage({ name: 'skiller', version: '0.1.0-alpha.2' });
  const base = await serve(t, { '/appimage': good, '/SHA256SUMS': `${sha('x')}  Skiller-0.1.0-alpha.2-arm64.dmg\n${sha(good)}  ${name}\n` });
  const published = withLinux('v0.1.0-alpha.2');
  published.assets = published.assets.map((entry) => entry.name === name ? { ...entry, browser_download_url: `${base}/appimage`, size: good.length }
    : entry.name === 'SHA256SUMS' ? { ...entry, browser_download_url: `${base}/SHA256SUMS` } : entry);
  const target = join(dir, 'Applications/Skiller.AppImage');
  mkdirSync(join(dir, 'Applications'));
  writeFileSync(target, 'the old AppImage');
  const calls: string[] = [];
  const updater = createAppUpdater({
    current: '0.1.0-alpha.1', arch: 'x64', platform: 'linux', unavailable: null, dir: join(dir, 'updates'),
    fetch: async (url, init) => url === 'feed' ? new Response(JSON.stringify([published])) : fetch(url, init),
    feedUrl: 'feed', bundlePath: target,
    launchSwap: (script, args) => {
      assert.equal(readFileSync(script, 'utf8'), LINUX_SWAP_SCRIPT);
      calls.push(`swap ${args.slice(1, 3).map((path) => path.split('/').slice(-2).join('/')).join(' ')} ${args.slice(5).join(' ')}`);
    },
    relaunchArgs: ['--flag'],
    quit: () => { calls.push('quit'); }, openPath: async () => {},
  });
  const checked = await updater.check();
  assert.ok(checked.state === 'available' && checked.release.dmg.name === name);
  updater.download();
  for (let i = 0; i < 300 && ['downloading', 'verifying'].includes(updater.view().state); i++) await new Promise((done) => setTimeout(done, 10));
  const view = updater.view();
  assert.ok(view.state === 'ready', JSON.stringify(view));
  assert.deepEqual(view.install, { kind: 'replace' }, 'a writable AppImage replaces itself');
  const staged = join(dir, 'updates/0.1.0-alpha.2', name);
  assert.equal(statSync(staged).mode & 0o777, 0o755);
  updater.install();
  assert.deepEqual(calls, [`swap Applications/Skiller.AppImage 0.1.0-alpha.2/${name} 0.1.0-alpha.2 --flag`, 'quit']);
});

test('on Linux the installer plan shows the verified AppImage in the file manager, and never opens it', async (t) => {
  const dir = temp(t);
  const file = join(dir, 'updates/0.1.0-alpha.2', release.dmg.name);
  mkdirSync(join(dir, 'updates/0.1.0-alpha.2'), { recursive: true });
  writeFileSync(file, 'verified');
  // Skiller couldn't replace itself last time: the download is kept and offered.
  writeFileSync(join(dir, 'updates/swap.log'), "couldn't move the old app aside\n");
  writeFileSync(join(dir, 'updates/pending.json'), JSON.stringify({ from: '0.1.0-alpha.1', to: '0.1.0-alpha.2', target: '/opt/skiller/Skiller.AppImage', release }));
  const calls: string[] = [];
  const updater = createAppUpdater({
    current: '0.1.0-alpha.1', arch: 'x64', platform: 'linux', unavailable: null, dir: join(dir, 'updates'), fetch: async () => new Response('[]'),
    feedUrl: 'feed', bundlePath: '/opt/skiller/Skiller.AppImage', quit: () => {},
    openPath: async (path) => { calls.push(`open ${path}`); }, reveal: (path) => { calls.push(`reveal ${path}`); },
  });
  const view = updater.view();
  assert.ok(view.state === 'ready' && view.install.kind === 'installer' && view.install.folder === '/opt/skiller');
  await updater.openInstaller();
  assert.deepEqual(calls, [`reveal ${file}`]);
});

test('on Linux a version that did not start is named for this computer', (t) => {
  const dir = temp(t);
  mkdirSync(join(dir, 'updates'));
  writeFileSync(join(dir, 'updates/swap.log'), "Mon swap: the new version didn't start; restoring the old one\n");
  writeFileSync(join(dir, 'updates/pending.json'), JSON.stringify({ from: '0.1.0-alpha.1', to: '0.1.0-alpha.2', target: '/home/you/Skiller.AppImage' }));
  const updater = createAppUpdater({
    current: '0.1.0-alpha.1', arch: 'x64', platform: 'linux', unavailable: null, dir: join(dir, 'updates'), fetch: async () => new Response('[]'),
    feedUrl: 'feed', bundlePath: '/home/you/Skiller.AppImage', quit: () => {}, openPath: async () => {},
  });
  const view = updater.view();
  assert.equal(view.state === 'error' ? view.message : '', "Skiller 0.1.0-alpha.2 didn't start on this computer, so Skiller put 0.1.0-alpha.1 back. It isn't offered again; a newer version will be.");
  assert.notEqual(LINUX_SWAP_SCRIPT, SWAP_SCRIPT);
});

// ---------------------------------------------------------------------------------------------------------------
// The Linux swap script, run for real (it needs setsid and /proc, so Linux only)
// ---------------------------------------------------------------------------------------------------------------

const linuxOnly = { skip: process.platform !== 'linux' ? 'the Linux swap script needs setsid and /proc, which only Linux has' : false };

/** Runs the swap script as Skiller would, after a process that already exited, with an AppImage's variables set. */
const runSwap = async (dir: string, { newBody, oldBody }: { newBody: string; oldBody: string }) => {
  const updates = join(dir, 'updates');
  mkdirSync(join(updates, '0.1.0-alpha.2'), { recursive: true });
  const target = join(dir, 'Applications/Skiller.AppImage');
  mkdirSync(join(dir, 'Applications'), { recursive: true });
  writeFileSync(target, fakeAppImage({ name: 'skiller', version: '0.1.0-alpha.1' }, oldBody), { mode: 0o755 });
  const staged = join(updates, '0.1.0-alpha.2/Skiller-0.1.0-alpha.2-x86_64.AppImage');
  writeFileSync(staged, fakeAppImage({ name: 'skiller', version: '0.1.0-alpha.2' }, newBody), { mode: 0o755 });
  const script = join(updates, 'swap.sh');
  writeFileSync(script, LINUX_SWAP_SCRIPT, { mode: 0o700 });
  const gone = spawnSync('true').pid;
  const mount = '/tmp/.mount_SkillrAbCdEf';
  const child = spawn('/bin/bash', [script, String(gone), target, staged, join(updates, 'swap.log'), join(updates, 'started'), '0.1.0-alpha.2', '--flag', 'a value'], {
    // fd 5 stands for a socket the old app left open without close-on-exec.
    stdio: ['ignore', 'ignore', 'ignore', 'ignore', 'ignore', 'pipe'],
    env: {
      HOME: dir, APPDIR: mount, APPIMAGE: target, ARGV0: 'Skiller.AppImage', OWD: dir,
      PATH: `${mount}/usr/bin:${mount}:/usr/local/bin:/usr/bin:/bin`, LD_LIBRARY_PATH: `${mount}/usr/lib`,
      XDG_DATA_DIRS: `${mount}/usr/share/:/usr/local/share:/usr/share`, GSETTINGS_SCHEMA_DIR: `${mount}/usr/share/glib-2.0/schemas`,
    },
  });
  const code = await new Promise<number | null>((done) => child.on('exit', done));
  const log = readFileSync(join(updates, 'swap.log'), 'utf8').trimEnd().split('\n');
  return { code, target, staged, updates, log };
};

const waitFor = async (path: string): Promise<boolean> => {
  for (let i = 0; i < 100 && !existsSync(path); i++) await new Promise((done) => setTimeout(done, 50));
  return existsSync(path);
};

test('Linux swap: the new AppImage takes the old one\'s place and starts clean, with Skiller\'s arguments; the old copy goes', linuxOnly, async (t) => {
  const dir = temp(t);
  const out = join(dir, 'out');
  mkdirSync(out);
  const newBody = `env > "${out}/env"; printf '%s\\n' "$@" > "${out}/args"; ps -o pgid= -p $$ | tr -d ' ' > "${out}/pgid"; echo $$ > "${out}/pid"; [ -e /proc/$$/fd/5 ] && touch "${out}/fd5"
printf '0.1.0-alpha.2' > "${dir}/updates/started"`;
  const run = await runSwap(dir, { newBody, oldBody: `touch "${out}/old-ran"` });
  assert.equal(run.code, 0, run.log.join('\n'));
  assert.match(run.log.at(-1)!, /swap: the new version started$/);
  assert.match(readFileSync(run.target, 'utf8'), /"version":"0\.1\.0-alpha\.2"/);
  assert.equal(existsSync(`${run.target}.previous`), false, 'the old copy is removed once the new one started');
  assert.equal(existsSync(run.staged), false);
  assert.equal(existsSync(join(out, 'old-ran')), false);
  assert.deepEqual(readFileSync(join(out, 'args'), 'utf8').trimEnd().split('\n'), ['--flag', 'a value']);
  assert.equal(readFileSync(join(out, 'pgid'), 'utf8').trim(), readFileSync(join(out, 'pid'), 'utf8').trim(), 'started in its own process group');
  assert.equal(existsSync(join(out, 'fd5')), false, 'nothing the old app had open reaches the new one');
  const env = Object.fromEntries(readFileSync(join(out, 'env'), 'utf8').trimEnd().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  for (const name of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD', 'LD_LIBRARY_PATH', 'GSETTINGS_SCHEMA_DIR']) assert.equal(env[name], undefined, name);
  assert.equal(env.PATH, '/usr/local/bin:/usr/bin:/bin');
  assert.equal(env.XDG_DATA_DIRS, '/usr/local/share:/usr/share');
});

test('Linux swap: a new AppImage that exits at start is replaced by the old one, which opens again', linuxOnly, async (t) => {
  const dir = temp(t);
  const out = join(dir, 'out');
  mkdirSync(out);
  const run = await runSwap(dir, { newBody: 'exit 3', oldBody: `printf '%s\\n' "$@" > "${out}/old-args"` });
  assert.equal(run.code, 1);
  assert.match(run.log.at(-1)!, /swap: the new version didn't start; restoring the old one$/, 'the last line, which the old version reads');
  assert.match(readFileSync(run.target, 'utf8'), /"version":"0\.1\.0-alpha\.1"/);
  assert.equal(existsSync(`${run.target}.previous`), false);
  assert.ok(await waitFor(join(out, 'old-args')), 'the old version was started again');
  assert.deepEqual(readFileSync(join(out, 'old-args'), 'utf8').trimEnd().split('\n'), ['--flag', 'a value']);
});

// ---------------------------------------------------------------------------------------------------------------
// The AppImage's search paths, and the words for each system
// ---------------------------------------------------------------------------------------------------------------

test('started from an AppImage, the mount\'s folders leave the search paths, and nothing else changes', () => {
  const mount = '/tmp/.mount_SkillrAb12cd';
  const appRun = {
    APPIMAGE: '/home/you/Applications/Skiller-0.1.0-x86_64.AppImage', APPDIR: mount,
    PATH: `${mount}:${mount}/usr/sbin:/home/you/.local/bin:/usr/local/bin:/usr/bin:/bin`,
    XDG_DATA_DIRS: `${mount}/usr/share/:/usr/local/share:/usr/share`, LD_LIBRARY_PATH: `${mount}/usr/lib`, GSETTINGS_SCHEMA_DIR: `${mount}/usr/share/glib-2.0/schemas`,
  };
  assert.deepEqual(appImageEnvFixes(appRun), {
    PATH: '/home/you/.local/bin:/usr/local/bin:/usr/bin:/bin', XDG_DATA_DIRS: '/usr/local/share:/usr/share', LD_LIBRARY_PATH: null, GSETTINGS_SCHEMA_DIR: null,
  });
  assert.deepEqual(appImageEnvFixes({ ...appRun, PATH: `${mount}:${mount}-tools/bin:/usr/bin`, XDG_DATA_DIRS: undefined, LD_LIBRARY_PATH: undefined, GSETTINGS_SCHEMA_DIR: undefined }),
    { PATH: `${mount}-tools/bin:/usr/bin` }, 'a folder that only starts with the mount\'s name is someone else\'s');
  assert.deepEqual(appImageEnvFixes({ PATH: '/opt/homebrew/bin:/usr/bin:/bin' }), {}, 'not an AppImage: nothing to do');
});

test('the window says "this Mac" and ⌘ on a Mac, "this computer" and Ctrl on Linux', () => {
  assert.equal(platformOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Skiller/0.1.0 Electron/45.4.1'), 'darwin');
  assert.equal(platformOf('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Skiller/0.1.0 Electron/45.4.1'), 'linux');
  assert.equal(platformWords('darwin'), MAC);
  const linux = platformWords('linux');
  assert.deepEqual([linux.here, linux.Here, linux.mod, linux.mac], ['this computer', 'This computer', 'Ctrl+', false]);
  const empty = { skills: { total: 0, private: 0, shared: 0, team: 0 } } as Parameters<typeof overviewSummary>[0];
  assert.equal(overviewSummary(empty, linux), 'No skills found on this computer yet.');
  assert.equal(overviewSummary(empty), 'No skills found on this Mac yet.');
  assert.equal(HERE, process.platform === 'darwin' ? 'this Mac' : 'this computer', 'the engine names the computer it runs on');
});

// ---------------------------------------------------------------------------------------------------------------
// Evals without a sandbox (Linux)
// ---------------------------------------------------------------------------------------------------------------

test('without a sandbox (Linux), Settings claims no coverage and says trials are off; nothing runs unsandboxed', { skip: sandboxAvailable() ? 'this Mac has sandbox-exec; the Mac\'s sandbox has its own tests' : false }, async (t) => {
  const home = temp(t);
  makeFixtureHome(home);
  const settings = await createEngine({ home }).agentSettings();
  assert.deepEqual(settings.sandbox, { available: false, covers: [], doesNotCover: [] });
  if (process.platform === 'linux') {
    assert.match(NO_SANDBOX.trial, /doesn't run trials on Linux yet/);
    assert.doesNotMatch(Object.values(NO_SANDBOX).join(' '), /sandbox-exec/, 'Linux is never told about a macOS tool');
  }
});

test('without a sandbox the tour never offers an ACP agent to draft or run trials; T3 Code still drafts', () => {
  const linux: AgentSettingsView = {
    backend: 't3', configured: true, agent: null, agents: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true, missing: null, custom: false, apiHosts: [], model: null }],
    t3: { installed: false, path: null, model: null }, trialAgent: null, file: '', sandbox: { available: false, covers: [], doesNotCover: [] },
  };
  assert.deepEqual(trialSetup(linux), { drafts: null, runs: null, offer: null }, 'Claude Code is installed, but drafting with it would be refused');
  assert.deepEqual(trialSetup({ ...linux, backend: 'acp', agent: 'claude' }), { drafts: null, runs: null, offer: null });
  assert.deepEqual(trialSetup({ ...linux, t3: { installed: true, path: '/x/t3', model: null } }), { drafts: 'T3 Code', runs: null, offer: null });
  const claude = agentChoices(linux, null, platformWords('linux')).find((c) => c.key === 'acp:claude');
  assert.deepEqual([claude?.ready, claude?.status], [false, 'no sandbox here']);
  // With the sandbox (a Mac) the same view offers Claude Code, as before.
  assert.deepEqual(trialSetup({ ...linux, trialAgent: 'Claude Code', sandbox: { available: true, covers: [], doesNotCover: [] } }), { drafts: null, runs: 'Claude Code', offer: { id: 'claude', name: 'Claude Code' } });
});

