#!/usr/bin/env node
// Control CLI for verify-skiller, from create-verification-skill's starter.
//
// Needs `playwright` (and `electron` for Electron apps): in the repo's devDependencies
// in `committed` mode, in the local store's own package.json in `local` mode. ffmpeg
// on PATH for Electron video and the blank-video check.
//
// Commands:
//   launch [--areas a,b]        start the app (and its services), seed base data and the
//                               named areas (default: every area)
//   seed --areas a,b            seed more areas into a running instance
//   doctor [--pre]              is this instance worth driving? --pre runs before launch
//   drive <journey.mjs> [--label before|after|<name>] [--app <Skiller.app>]
//                               run one journey (UI with video, or HTTP with a request log);
//                               prints PASS, FAIL or INCONCLUSIVE. --app drives a packaged
//                               app (release/mac-arm64/Skiller.app) instead of the unpacked build
//   areas [--changed [<base>]] [paths...]
//                               list areas and what they own, or map paths (or the diff
//                               against <base>, default origin/HEAD) to areas
//   screenshot [path-or-url]    one PNG of the app into the run folder
//   snapshot [path-or-url]      ARIA snapshot of the app into the run folder
//   info                        run id, run folder, pids, ports
//   cleanup                     stop what this run started; evidence stays
//
// Run output always goes to /tmp/<repo>-<run-id>/. Nothing here writes inside the repo.
// Run it from the repo root. In `local` storage mode this file is reached through a
// symlink; imports resolve from its real folder, so `playwright` comes from there.

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SKILL_DIR = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// APP: fill this in from the repo. Every value must come from the interview.
// ---------------------------------------------------------------------------
// The real home, captured before anything moves HOME. Used only when VERIFY_REAL_HOME=1.
const REAL_HOME = process.env.HOME;
const USE_REAL_HOME = process.env.VERIFY_REAL_HOME === '1';
// VERIFY_HOME=<dir>: drive a home you prepared (a sandboxed copy of real skills, say) instead of the fixture. The app
// scans and writes there; HOME stays yours so a signed-in agent (T3 Code, Claude over ACP) can run the loop for real.
// The folder must have "skiller" in its path and must not be your real home.
const GIVEN_HOME = (() => {
  const dir = process.env.VERIFY_HOME;
  if (!dir) return null;
  const abs = path.resolve(dir);
  if (!abs.includes('skiller') || abs === REAL_HOME) throw new Error(`VERIFY_HOME must be a prepared copy with "skiller" in its path, not ${abs}`);
  return abs;
})();
// `--app <Skiller.app>`: drive that packaged app (its own executable, bundle and fixtures) instead of the unpacked build.
const PACKAGED_APP = (() => {
  const i = process.argv.indexOf('--app');
  return i >= 0 && process.argv[i + 1] ? fs.realpathSync(process.argv[i + 1]) : null;
})();

const APP = {
  name: 'skiller',
  kind: 'electron',
  services: [],
  baseUrl: null,
  apiBaseUrl: null,
  auth: null,
  sharedData: false,

  electron: {
    // Playwright launches Electron from package.json "main" (app/out/main/index.mjs), a fresh app per drive.
    mode: '_electron',
    main: '.',
    args: [],
    windowUrl: 'renderer/index.html',
    // VERIFY_VIDEO=native tries Playwright's recordVideo; a blank or missing recording falls back to the frames.
    video: process.env.VERIFY_VIDEO === 'native' ? 'native' : 'frames',
    cdpPort: 9333,
    start: null,
  },

  envFiles: [],

  isolation: {
    // Skiller makes no network calls; offline proves it. A VERIFY_HOME drive runs a real agent, whose model API goes
    // through Skiller's egress proxy in the app, so it runs online.
    offline: !GIVEN_HOME,
    // Electron's own profile goes to the run folder, never ~/Library/Application Support.
    scratchHome: true,
    // The fake home from tests/fixture-home.ts: links into a git repo, a stale lock, drifted plugin copies,
    // skipped .trash/.staging folders, and a small bald-mode router. VERIFY_REAL_HOME=1 leaves it empty and
    // points the app at the real home instead (read-only).
    seedHome: async (_run, home) => {
      if (USE_REAL_HOME || GIVEN_HOME) return;
      const { makeFixtureHome, withFakeAgent, withSessionLogs } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
      makeFixtureHome(home);
      // A month of Claude Code and Codex sessions, so Skills' Used column and strip have numbers (SESSION_USES).
      withSessionLogs(home);
      // The built-in agent is the scripted ACP agent (fixtures/fake-acp-agent): no real agent, no model, no network.
      // A short delay between its steps lets a drive see a run going, and cancel it.
      withFakeAgent(home, ['--delay-ms', '120']);
      // The fixture is a home Skiller hasn't used, so the first-launch tour would open. Journeys start past it;
      // VERIFY_TOUR=1 keeps it, for journeys/onboarding.mjs.
      if (process.env.VERIFY_TOUR !== '1') fs.writeFileSync(path.join(home, '.skiller/onboarding.json'), JSON.stringify({ version: 1, state: 'done', step: 'welcome' }));
    },
  },

  // The app scans SKILLER_HOME. Point it at the scratch home, or at the real one for a real-data drive.
  // SKILLER_OPEN_STUB: Open in records `<app id>\t<folder>` in the run folder instead of opening an app.
  // SKILLER_EDITORS: on a fake home, the apps Open in lists (VERIFY_EDITORS overrides), not the ones on this Mac.
  env: (run) => ({
    SKILLER_HOME: USE_REAL_HOME ? REAL_HOME : GIVEN_HOME ?? path.join(run.dir, 'home'),
    SKILLER_OPEN_STUB: path.join(run.dir, 'opened.log'),
    SKILLER_EDITORS: process.env.VERIFY_EDITORS ?? 'cursor,vscode,zed,terminal,ghostty',
    // SKILLER_T3 (tour drives): T3 Code is the stand-in at this path when a journey puts one there, else not on the
    // Mac, so a real T3 Code never decides what the tour shows.
    ...(process.env.VERIFY_TOUR === '1' ? { SKILLER_T3: path.join(run.dir, 't3-stand-in/t3') } : {}),
    ...(GIVEN_HOME ? { HOME: REAL_HOME } : {}),
    // VERIFY_UPDATES_FEED: a releases list on 127.0.0.1 (journeys/updates.mjs), so the updater finds a newer release.
    ...(process.env.VERIFY_UPDATES_FEED ? { SKILLER_UPDATES_FEED: process.env.VERIFY_UPDATES_FEED } : {}),
  }),

  scratch: ['user-data', 'home'],

  dataCheck: async () => ({ ok: true, detail: USE_REAL_HOME ? `real home ${REAL_HOME} (read-only)` : GIVEN_HOME ? `prepared home ${GIVEN_HOME} (VERIFY_HOME)` : 'fixture home, seeded per drive' }),
  seed: async () => {},
  buildRevision: async () => null,

  // pnpm app:build writes the main bundle; any source newer than it means a stale build.
  bundle: 'app/out/main/index.mjs',
  sourceDirs: ['src', 'app/main', 'app/renderer'],

  // VERIFY_VIEWPORT=960x600 drives a smaller window (960 is the app's minimum width).
  viewport: (() => {
    const m = /^(\d+)x(\d+)$/.exec(process.env.VERIFY_VIEWPORT ?? '');
    return m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 1440, height: 900 };
  })(),
};
// ---------------------------------------------------------------------------

// sandbox-exec profile for isolation.offline: loopback and Unix sockets only.
// Blocking in-process (NODE_OPTIONS=--require a fetch/net stub) does not work for
// Electron: under Playwright, NODE_OPTIONS never reaches Electron's main process.
// Skiller runs eval trials inside its own sandbox-exec, and macOS refuses to apply a
// sandbox inside another one, so /usr/bin/sandbox-exec alone runs outside this one.
// What it runs is held by Skiller's profile instead, which is stricter on the network
// (only the trial's own loopback ports): src/engine/evals/sandbox.ts.
const OFFLINE_PROFILE = `(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(allow network-outbound (remote unix-socket))
(allow process-exec (literal "/usr/bin/sandbox-exec") (with no-sandbox))`;
const OFFLINE_COMMANDS = new Set(['launch', 'drive', 'screenshot', 'snapshot']);

const REPO = gitIn(process.cwd(), ['rev-parse', '--show-toplevel']) || process.cwd();
const REPO_NAME = path.basename(REPO);
// Keyed by the checkout's path, not just its folder name: two clones or worktrees
// that share a name must never share a "latest run".
const LATEST = `/tmp/${REPO_NAME}-${createHash('sha1').update(REPO).digest('hex').slice(0, 8)}-latest-run`;

function gitIn(cwd, args) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
}
function git(args) { return gitIn(REPO, args); }

function runInfo({ create = false } = {}) {
  let id = process.env.RUN_ID;
  if (!id && !create && fs.existsSync(LATEST)) id = fs.readFileSync(LATEST, 'utf8').trim();
  if (!id) id = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')}-${randomBytes(2).toString('hex')}`;
  const dir = `/tmp/${REPO_NAME}-${id}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(LATEST, id);
  const stateFile = path.join(dir, 'state.json');
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { pids: [] };
  return { id, dir, stateFile, state, save() { fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); } };
}

function portPids(port) {
  try { return execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number); }
  catch { return []; }
}
function pidCwd(pid) {
  try {
    const out = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' });
    return out.split('\n').find((l) => l.startsWith('n'))?.slice(1) ?? null;
  } catch { return null; }
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

async function waitFor(url, ms = 120000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.status < 500) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** The packaged app's executable (the one file in Contents/MacOS), its bundle and its version. */
function packaged() {
  if (!PACKAGED_APP) return null;
  const macos = path.join(PACKAGED_APP, 'Contents/MacOS');
  if (!fs.existsSync(macos)) throw new Error(`--app ${PACKAGED_APP}: no Contents/MacOS; pass the .app folder (pnpm app:package writes release/mac-arm64/Skiller.app)`);
  const exe = fs.readdirSync(macos).find((f) => !f.startsWith('.'));
  const resources = path.join(PACKAGED_APP, 'Contents/Resources/app');
  const version = JSON.parse(fs.readFileSync(path.join(resources, 'package.json'), 'utf8')).version ?? null;
  return { app: PACKAGED_APP, executable: path.join(macos, exe), bundle: path.join(resources, APP.bundle), version };
}

function homeDirs(run) {
  return { home: path.join(run.dir, 'home'), userData: path.join(run.dir, 'user-data') };
}

// The env the app and its services get. With scratchHome: a minimal env with HOME
// and the XDG dirs in the run folder, so nothing from your shell (tokens, real config
// paths) reaches the app. Add what the app needs in APP.env.
function appEnv(run) {
  if (!APP.isolation.scratchHome) return { ...process.env, ...APP.env(run) };
  const { home } = homeDirs(run);
  return {
    HOME: home, USER: process.env.USER ?? 'verify', LANG: process.env.LANG ?? 'en_US.UTF-8',
    TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: process.env.PATH,
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    ...APP.env(run),
  };
}

// Electron flags isolation needs. Chromium's own sandbox cannot start inside
// sandbox-exec, so an offline Electron runs with --no-sandbox.
function electronIsolationArgs(run) {
  return [
    ...(APP.isolation.scratchHome ? [`--user-data-dir=${homeDirs(run).userData}`] : []),
    ...(APP.isolation.offline ? ['--no-sandbox'] : []),
  ];
}

// A fresh scratch home before every launch, so before and after start from the same world.
async function freshHome(run, seed = null) {
  if (!APP.isolation.scratchHome) return;
  const { home, userData } = homeDirs(run);
  for (const dir of [home, userData]) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); }
  await APP.isolation.seedHome(run, home);
  // A journey's own `export const seed = ({ home, run }) => …` runs after the fixture, before the app starts.
  if (seed && !USE_REAL_HOME && !GIVEN_HOME) await seed({ home, run, repo: REPO });
}

// VERIFY_PERSONA=<json> ({ username, hostname, homedir }): what the app's main process sees as the account, so no real
// user name, machine name or home folder reaches a frame. Patched into node:os after each launch, before the first
// screen is driven. Recordings meant to be shared use it (flows/run-flows.mjs).
const PERSONA = (() => { try { return process.env.VERIFY_PERSONA ? JSON.parse(process.env.VERIFY_PERSONA) : null; } catch { return null; } })();
const PERSONA_PATCH = (_electron, persona) => {
  const os = process.getBuiltinModule('node:os');
  const real = os.userInfo.bind(os);
  os.userInfo = (opts) => ({ ...real(opts), username: persona.username, homedir: persona.homedir });
  os.hostname = () => persona.hostname;
  process.getBuiltinModule('node:module').syncBuiltinESMExports();
  return os.userInfo().username === persona.username && os.hostname() === persona.hostname;
};

// VERIFY_AEROSPACE_WORKSPACE=<name>: with the AeroSpace window manager, move this drive's window (by its pid, never
// anyone else's) to that workspace so it never tiles over the windows in use. Frames are page screenshots, so the
// recording keeps its viewport size wherever the window sits. Best effort; nothing changes in AeroSpace's config.
function moveToWorkspace(pid) {
  const ws = process.env.VERIFY_AEROSPACE_WORKSPACE;
  if (!ws) return;
  try {
    const rows = execFileSync('aerospace', ['list-windows', '--all', '--format', '%{window-id}|%{app-pid}'], { encoding: 'utf8', timeout: 5000 });
    for (const line of rows.split('\n')) {
      const [id, p] = line.split('|');
      if (Number(p) === pid) execFileSync('aerospace', ['move-node-to-workspace', '--window-id', id, ws], { timeout: 5000 });
    }
  } catch {}
}

// Inside the offline sandbox: does the network answer? Self-contained, so it can run in
// Electron's main process via electronApp.evaluate. A probe that gets through makes
// the drive INCONCLUSIVE.
const NETWORK_PROBE = async () => {
  try { await fetch('https://example.com', { signal: AbortSignal.timeout(5000) }); return 'reached'; }
  catch (e) { return `refused (${e.cause?.code ?? e.message})`; }
};

function startDetached(run, name, cmd, args) {
  const log = fs.openSync(path.join(run.dir, `${name}.log`), 'a');
  const child = spawn(cmd, args, {
    cwd: REPO, detached: true, stdio: ['ignore', log, log],
    env: appEnv(run),
  });
  child.unref();
  run.state.pids.push({ name, pid: child.pid });
  run.save();
  return child.pid;
}

// ---------------------------------------------------------------------------
// doctor
// ---------------------------------------------------------------------------
async function doctor({ pre = false } = {}) {
  const run = runInfo();
  const rows = [];
  const add = (check, ok, detail) => rows.push({ check, ok, detail });

  // 1. Env files exist and git ignores them.
  for (const f of APP.envFiles) {
    const abs = path.join(REPO, f);
    if (!fs.existsSync(abs)) { add(`env ${f}`, false, 'missing'); continue; }
    let ignored = false;
    try { execFileSync('git', ['check-ignore', '-q', f], { cwd: REPO }); ignored = true; } catch {}
    const tracked = !!git(['ls-files', f]);
    add(`env ${f}`, ignored && !tracked, ignored && !tracked ? 'present, ignored' : 'NOT IGNORED or tracked by git');
  }

  // Tools the evidence and isolation depend on.
  if (APP.kind === 'electron') add('ffmpeg', !!FFMPEG, FFMPEG ?? 'missing: Electron video is encoded from frames with ffmpeg (brew install ffmpeg)');
  if (APP.isolation.offline) {
    const ok = process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec');
    add('offline sandbox', ok, ok ? 'sandbox-exec, loopback only' : 'isolation.offline needs macOS sandbox-exec; on Linux wrap the CLI in `unshare -rn` (bring lo up) yourself');
  }

  // 2. Ports: free before launch, owned by this run after.
  const ours = new Set(run.state.pids.map((p) => p.pid));
  const ports = APP.services.map((s) => s.port).filter(Boolean);
  if (APP.kind === 'electron' && APP.electron.mode === 'cdp') ports.push(APP.electron.cdpPort);
  for (const port of ports) {
    const holders = portPids(port);
    if (pre) { add(`port ${port}`, holders.length === 0, holders.length ? `held by pid ${holders.join(',')}` : 'free'); continue; }
    if (!holders.length) { add(`port ${port}`, false, 'nothing listening'); continue; }
    // The listener is often a child of the pid we spawned; accept it when its cwd is this checkout.
    const mine = holders.some((pid) => ours.has(pid) || (pidCwd(pid) ?? '').startsWith(REPO));
    add(`port ${port}`, mine, mine ? `ours (pid ${holders.join(',')}, cwd in this checkout)` : `held by another process (pid ${holders.join(',')}, cwd ${holders.map(pidCwd).join(',')})`);
  }

  if (!pre) {
    // 3. Running build matches this checkout.
    const head = git(['rev-parse', 'HEAD']);
    const dirty = !!git(['status', '--porcelain', '--untracked-files=no']);
    const rev = await APP.buildRevision(run).catch(() => null);
    if (rev) add('build revision', rev === head, `running ${rev}, checkout ${head}${dirty ? ' (+ uncommitted edits)' : ''}`);
    if (APP.bundle) {
      const pk = packaged();
      if (!pk) {
        const binary = path.join(REPO, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
        add('Electron', fs.existsSync(binary), fs.existsSync(binary) ? 'installed' : 'missing binary, run node node_modules/electron/install.js');
      }
      const bundle = pk ? pk.bundle : path.join(REPO, APP.bundle);
      if (!fs.existsSync(bundle)) add('bundle', false, `${pk ? bundle : APP.bundle} missing, ${pk ? 'pnpm app:package' : 'build'} first`);
      else {
        const built = fs.statSync(bundle).mtimeMs;
        const newer = newestSource() > built;
        add(pk ? 'packaged app' : 'bundle', !newer, newer ? `STALE ${pk ? 'PACKAGE' : 'BUILD'}: source edited after ${pk ? `${pk.app} was packaged` : 'the bundle was built'}` : `${pk ? `${pk.app} (v${pk.version}) ` : ''}newer than source`);
      }
    }
    for (const s of APP.services) {
      if (!s.readyUrl) continue;
      add(`ready ${s.name}`, await waitFor(s.readyUrl, 3000), s.readyUrl);
    }
    // 4. Data ready: the base data, then each seeded area on its own line.
    const d = await APP.dataCheck(run).catch((e) => ({ ok: false, detail: String(e) }));
    add('data', d.ok, d.detail);
    add('shared data', true, APP.sharedData ? 'YES: touch only records tagged ' + tagFor(run) : 'no, per-run data');
  }

  for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${r.check}: ${r.detail}`);
  const ok = rows.every((r) => r.ok);
  // An area that is not ready makes only its own journeys INCONCLUSIVE; it never blocks the run.
  if (!pre) {
    for (const a of await loadAreas(run.state.areas)) {
      const r = await areaReady(run, a);
      console.log(`${r.ok ? 'ok  ' : 'WARN'}  area ${a.name}: ${r.detail}${r.ok ? '' : ' (its journeys will be INCONCLUSIVE)'}`);
    }
  }
  console.log(ok ? 'doctor: ok' : 'doctor: NOT OK, fix before driving');
  console.log(`run: ${run.dir}`);
  return ok;
}

// ---------------------------------------------------------------------------
// areas: areas/<area>/area.mjs says what the area owns, how to seed it, and how to
// tell it is ready. Journeys live in areas/<area>/journeys/, feature files in
// areas/<area>/features/. An app with no areas/ folder works as before.
// ---------------------------------------------------------------------------
const tagFor = (run) => `vr-${run.id}`;

async function loadAreas(names) {
  const root = path.join(SKILL_DIR, 'areas');
  if (!fs.existsSync(root)) return [];
  const all = fs.readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(root, e.name, 'area.mjs')))
    .map((e) => e.name).sort();
  const pick = names?.length ? names : all;
  const unknown = pick.filter((n) => !all.includes(n));
  if (unknown.length) throw new Error(`unknown area: ${unknown.join(', ')} (have: ${all.join(', ') || 'none'})`);
  return Promise.all(pick.map(async (name) => ({ name, ...(await import(pathToFileURL(path.join(root, name, 'area.mjs')).href)) })));
}

async function areaReady(run, area) {
  if (!area.ready) return { ok: true, detail: 'no ready check' };
  const auth = makeAuth(run);
  try { return await area.ready({ run, tag: tagFor(run), as: auth.as }); }
  catch (e) { return { ok: false, detail: String(e.message ?? e).split('\n')[0] }; }
  finally { await auth.close(); }
}

async function seedAreas(run, names) {
  const areas = await loadAreas(names);
  const auth = makeAuth(run);
  try {
    for (const a of areas) {
      if (a.seed) await a.seed({ run, tag: tagFor(run), as: auth.as });
      console.log(`seeded area ${a.name}`);
    }
  } finally { await auth.close(); }
  run.state.areas = [...new Set([...(run.state.areas ?? []), ...areas.map((a) => a.name)])];
  run.save();
}

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { i++; if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*'; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

// Map paths to areas. Paths no area owns are reported, never silently dropped.
async function areasCmd(args) {
  const areas = await loadAreas();
  let paths = args.filter((a) => !a.startsWith('--'));
  if (args.includes('--changed')) {
    const base = paths.shift() ?? 'origin/HEAD';
    const mergeBase = git(['merge-base', base, 'HEAD']);
    if (!mergeBase) throw new Error(`cannot resolve ${base}; pass a base, for example: areas --changed origin/main`);
    paths = (git(['diff', '--name-only', mergeBase]) ?? '').split('\n').filter(Boolean);
  }
  if (!paths.length) {
    for (const a of areas) {
      const o = a.owns ?? {};
      console.log(`${a.name}\n  paths:  ${(o.paths ?? []).join(', ')}\n  routes: ${(o.routes ?? []).join(', ')}\n  api:    ${(o.api ?? []).join(', ')}`);
    }
    if (!areas.length) console.log('no areas: the whole app is one area');
    return;
  }
  const hits = new Map(); const unowned = [];
  for (const p of paths) {
    const owners = areas.filter((a) => (a.owns?.paths ?? []).some((g) => globToRegExp(g).test(p)));
    if (!owners.length) unowned.push(p);
    for (const a of owners) hits.set(a.name, [...(hits.get(a.name) ?? []), p]);
  }
  for (const [name, ps] of hits) console.log(`${name}: ${ps.length} path(s)\n  ${ps.join('\n  ')}`);
  if (unowned.length) console.log(`no area: ${unowned.length} path(s)\n  ${unowned.join('\n  ')}`);
}

function newestSource() {
  let newest = 0;
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p); else newest = Math.max(newest, fs.statSync(p).mtimeMs);
    }
  };
  for (const d of APP.sourceDirs) walk(path.join(REPO, d));
  return newest;
}

// ---------------------------------------------------------------------------
// launch / cleanup
// ---------------------------------------------------------------------------
async function launch(areaNames) {
  const run = runInfo({ create: !process.env.RUN_ID });
  if (!(await doctor({ pre: true }))) process.exit(1);
  // Services keep this home for the run. An _electron drive makes its own fresh one.
  if (!(APP.kind === 'electron' && APP.electron.mode === '_electron')) await freshHome(run);
  for (const s of APP.services) {
    startDetached(run, s.name, s.cmd, s.args);
    if (s.readyUrl && !(await waitFor(s.readyUrl))) {
      console.error(`${s.name} not ready at ${s.readyUrl}; see ${run.dir}/${s.name}.log`);
      process.exit(1);
    }
  }
  if (APP.kind === 'electron' && APP.electron.mode === 'cdp') {
    const { cmd, args } = APP.electron.start;
    startDetached(run, 'electron', cmd, [...args, ...electronIsolationArgs(run)]);
    if (!(await waitFor(`http://127.0.0.1:${APP.electron.cdpPort}/json/version`))) {
      console.error(`Electron debug port ${APP.electron.cdpPort} never opened; see ${run.dir}/electron.log`);
      process.exit(1);
    }
  }
  await APP.seed(run);
  await seedAreas(run, areaNames);
  console.log(`launched. export RUN_ID=${run.id}`);
  console.log(`run: ${run.dir}`);
}

function cleanup() {
  const run = runInfo();
  for (const { name, pid } of run.state.pids) {
    // Kill the process group we started, never by name.
    try { process.kill(-pid, 'SIGTERM'); } catch {}
    try { process.kill(pid, 'SIGTERM'); } catch {}
    console.log(`stopped ${name} (pid ${pid})`);
  }
  run.state.pids = [];
  run.save();
  // The scratch home goes with the instance; evidence stays.
  for (const dir of Object.values(homeDirs(run))) fs.rmSync(dir, { recursive: true, force: true });
  // Cached logins are scratch, not evidence: they hold live session cookies or tokens.
  fs.rmSync(path.join(run.dir, 'auth'), { recursive: true, force: true });
  for (const entry of APP.scratch ?? []) fs.rmSync(path.join(run.dir, entry), { recursive: true, force: true });
  const left = fs.readdirSync(run.dir).filter((f) => f !== 'state.json');
  console.log(`evidence kept in ${run.dir} (${left.length} entries)`);
}

// ---------------------------------------------------------------------------
// auth: as(role) gives a logged-in page and a logged-in HTTP client for one user.
// The login runs once per role per run, through APP.auth.login, and is cached in
// the run folder (scratch, never evidence: it holds session cookies or tokens).
// ---------------------------------------------------------------------------
function makeAuth(run, { outDir = null, video = false } = {}) {
  const opened = [];
  const cache = new Map();
  const pages = new Map(); // role -> the journey's main page, so as(role) reuses it
  let browser = null;
  const getBrowser = async () => {
    if (!browser) browser = await (await import('playwright')).chromium.launch({ headless: !process.env.HEADED });
    return browser;
  };
  const credentials = async (role) => {
    const file = path.join(run.dir, 'auth', `${role}.json`);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!APP.auth?.login) throw new Error(`as('${role}'): APP.auth.login is not configured`);
    const context = await (await getBrowser()).newContext({ baseURL: APP.baseUrl });
    try {
      const creds = await APP.auth.login({ page: await context.newPage(), role, run });
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, JSON.stringify(creds ?? {}), { mode: 0o600 });
      return creds ?? {};
    } finally { await context.close(); }
  };
  const as = async (role) => {
    if (cache.has(role)) return cache.get(role);
    const creds = await credentials(role);
    const pw = await import('playwright');
    const raw = await pw.request.newContext({ baseURL: APP.apiBaseUrl, storageState: creds.storageState, extraHTTPHeaders: creds.headers });
    opened.push(() => raw.dispose());
    const api = outDir ? loggedApi(raw, path.join(outDir, 'http.ndjson'), role) : raw;
    let page = pages.get(role) ?? null;
    if (!page && APP.kind === 'web' && outDir && video) {
      const dir = path.join(outDir, `video-${role}`);
      const context = await (await getBrowser()).newContext({
        baseURL: APP.baseUrl, viewport: APP.viewport, storageState: creds.storageState, extraHTTPHeaders: creds.headers,
        recordVideo: { dir, size: APP.viewport },
      });
      opened.push(() => context.close());
      page = await context.newPage();
      await page.goto(APP.baseUrl);
    }
    const handle = { role, api, page };
    cache.set(role, handle);
    return handle;
  };
  const close = async () => {
    for (const fn of opened.reverse()) await fn().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  };
  return { as, credentials, adopt: (role, page) => pages.set(role, page), close };
}

// Every request an HTTP journey makes goes to http.ndjson: method, URL, status,
// timing and bodies (cut at 4 KB). Headers are left out, so tokens and cookies
// never reach the evidence.
function loggedApi(api, file, role) {
  const cut = (v) => { if (v == null) return null; const t = typeof v === 'string' ? v : JSON.stringify(v); return t.length > 4096 ? `${t.slice(0, 4096)}...` : t; };
  const wrap = (method) => async (url, opts = {}) => {
    const started = Date.now();
    const res = await api[method](url, opts);
    let body = null;
    try { body = cut(await res.text()); } catch {}
    fs.appendFileSync(file, JSON.stringify({
      at: new Date(started).toISOString(), role, method: method === 'fetch' ? (opts.method ?? 'GET') : method.toUpperCase(),
      url: res.url(), status: res.status(), ms: Date.now() - started,
      request: cut(opts.data ?? opts.form ?? null), response: body,
    }) + '\n');
    return res;
  };
  const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'fetch'];
  return new Proxy(api, { get: (t, k) => (methods.includes(k) ? wrap(k) : t[k]) });
}

// ---------------------------------------------------------------------------
// sessions: one page to drive, with video
// ---------------------------------------------------------------------------
// A session is { page, close, video }. video() runs after close and returns the
// evidence file, or null when nothing was recorded. `creds` (web) opens it logged in.
async function openSession(run, { videoDir, creds, seed } = {}) {
  const pw = await import('playwright');
  if (APP.kind === 'web') {
    const browser = await pw.chromium.launch({ headless: process.env.HEADED ? false : true });
    const context = await browser.newContext({
      baseURL: APP.baseUrl, viewport: APP.viewport,
      storageState: creds?.storageState, extraHTTPHeaders: creds?.headers,
      ...(videoDir ? { recordVideo: { dir: path.join(videoDir, 'native'), size: APP.viewport } } : {}),
    });
    const page = await context.newPage();
    await page.goto(APP.baseUrl);
    return {
      page,
      close: async () => { await context.close(); await browser.close(); },
      video: async () => (videoDir ? keepNativeVideo(page, videoDir) : null),
    };
  }
  if (APP.electron.mode === '_electron') {
    await freshHome(run, seed);
    const native = !!videoDir && APP.electron.video === 'native';
    const pk = packaged();
    const launchApp = async () => {
      const app = await pw._electron.launch({
        // A packaged app is its own executable with its bundle inside; the unpacked build is Electron given `main`.
        ...(pk ? { executablePath: pk.executable } : {}),
        args: [...(pk ? [] : [APP.electron.main]), ...APP.electron.args, ...electronIsolationArgs(run)],
        cwd: REPO,
        env: appEnv(run),
        ...(native ? { recordVideo: { dir: path.join(videoDir, 'native'), size: APP.viewport } } : {}),
      });
      const pid = app.process().pid;
      run.state.pids.push({ name: 'electron', pid });
      run.save();
      const quit = async () => {
        await app.close();
        run.state.pids = run.state.pids.filter((p) => p.pid !== pid);
        run.save();
      };
      try {
        if (PERSONA && !(await app.evaluate(PERSONA_PATCH, PERSONA))) throw new Error('VERIFY_PERSONA: the app kept its own account');
        const page = await electronWindow(app);
        moveToWorkspace(pid);
        await page.waitForLoadState('domcontentloaded');
        await page.setViewportSize(APP.viewport).catch(() => {});
        return { app, page, quit };
      } catch (e) {
        await quit().catch(() => {});
        throw e;
      }
    };
    let current = await launchApp();
    // Video from screenshots, not recordVideo: native recording of Electron windows
    // came out blank, or stalled the app's real window, on real apps. One video across relaunches.
    const frames = videoDir ? recordFrames(() => current.page, videoDir) : null;
    let framesVideo = null;
    const session = {
      page: current.page, electronApp: current.app,
      close: async () => { framesVideo = await frames?.stop(); await current.quit(); },
      // Quits the app and starts it again on the same home: what a restart keeps is on disk.
      relaunch: async () => {
        await current.quit();
        current = await launchApp();
        session.page = current.page;
        session.electronApp = current.app;
        return current.page;
      },
      video: async () => {
        if (!native) return framesVideo;
        const nativeVideo = await keepNativeVideo(current.page, videoDir);
        if (nativeVideo && videoBlank(nativeVideo)?.blank === false) {
          if (framesVideo) fs.rmSync(framesVideo, { force: true });
          return nativeVideo;
        }
        if (nativeVideo) fs.rmSync(nativeVideo, { force: true });
        console.log('native video blank or missing: kept the screenshot-frame video');
        return framesVideo;
      },
    };
    return session;
  }
  // cdp: attach to the instance `launch` started. Do not close it, only disconnect.
  const browser = await pw.chromium.connectOverCDP(`http://127.0.0.1:${APP.electron.cdpPort}`);
  const page = browser.contexts()[0]?.pages().find((p) => !APP.electron.windowUrl || p.url().includes(APP.electron.windowUrl));
  if (!page) throw new Error('no matching window on the CDP endpoint');
  const stopVideo = videoDir ? await cdpScreencast(page, videoDir) : null;
  let file = null;
  return { page, close: async () => { file = await stopVideo?.(); await browser.close(); }, video: async () => file };
}

// The window to drive. Apps often open a splash, placeholder or hidden helper window
// first; driving that one ends the drive when it closes.
async function electronWindow(app) {
  const want = APP.electron.windowUrl;
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    const page = app.windows().find((w) => !w.isClosed() && (!want || w.url().includes(want)));
    if (page) return page;
    await new Promise((r) => setTimeout(r, 200));
  }
  const open = app.windows().map((w) => w.url()).join(', ') || 'none';
  throw new Error(`no window${want ? ` with "${want}" in its URL` : ''} after 30s (open: ${open})`);
}

// Playwright records one video per window or page. Keep the driven page's as
// video.webm and drop the rest (a closed helper window's video is blank).
async function keepNativeVideo(page, videoDir) {
  const src = await page.video()?.path().catch(() => null);
  const dest = path.join(videoDir, 'video.webm');
  if (src && fs.existsSync(src)) fs.renameSync(src, dest);
  fs.rmSync(path.join(videoDir, 'native'), { recursive: true, force: true });
  return fs.existsSync(dest) ? dest : null;
}

// Video from screenshots every 250 ms until stopped, encoded with real timing.
// `pageOf` returns the page to film now: a relaunch swaps it, and the frames carry on into one video.
function recordFrames(pageOf, videoDir) {
  const framesDir = path.join(videoDir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const frames = [];
  let running = true;
  const loop = (async () => {
    while (running) {
      const page = pageOf();
      const file = path.join(framesDir, `${String(frames.length).padStart(6, '0')}.jpg`);
      const t = Date.now() / 1000;
      if (!page.isClosed() && await page.screenshot({ path: file, type: 'jpeg', quality: 80 }).then(() => true, () => false)) frames.push({ file, t });
      await new Promise((r) => setTimeout(r, 250));
    }
  })();
  return { stop: async () => { running = false; await loop; return encodeFrames(frames, Date.now() / 1000, videoDir); } };
}

// Video for an attached instance: CDP screencast frames.
async function cdpScreencast(page, videoDir) {
  const framesDir = path.join(videoDir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const session = await page.context().newCDPSession(page);
  const frames = [];
  session.on('Page.screencastFrame', async ({ data, sessionId }) => {
    const file = path.join(framesDir, `${String(frames.length).padStart(6, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ file, t: Date.now() / 1000 });
    await session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await session.send('Page.startScreencast', { format: 'jpeg', quality: 80 });
  return async () => {
    await session.send('Page.stopScreencast').catch(() => {});
    return encodeFrames(frames, Date.now() / 1000, videoDir);
  };
}

const FFMPEG = (() => {
  try { return execFileSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).trim() || null; }
  catch { return null; }
})();

// Frames to video.mp4, each frame held for its real duration. Returns the file or null.
function encodeFrames(frames, stoppedAt, videoDir) {
  const framesDir = path.join(videoDir, 'frames');
  if (!frames.length || !FFMPEG) {
    if (!FFMPEG && frames.length) console.log(`no ffmpeg: frames left in ${framesDir}`);
    return null;
  }
  const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.04, ((frames[i + 1]?.t ?? stoppedAt) - f.t)).toFixed(3)}`).join('\n');
  const listFile = path.join(framesDir, 'list.txt');
  fs.writeFileSync(listFile, `${list}\nfile '${frames.at(-1).file}'\n`);
  const file = path.join(videoDir, 'video.mp4');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
    '-vf', 'fps=25,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', file]);
  fs.rmSync(framesDir, { recursive: true, force: true });
  return file;
}

// Is the video one flat color all the way through? Samples 2 frames a second and
// takes the widest luma spread. null when ffmpeg is missing.
function videoBlank(file) {
  if (!FFMPEG) return null;
  try {
    const out = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', 'fps=2,signalstats,metadata=print:file=-', '-f', 'null', '-'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let min = 0, spread = 0, frames = 0;
    for (const line of out.split('\n')) {
      const m = line.match(/signalstats\.(YMIN|YMAX)=(\d+)/);
      if (!m) continue;
      if (m[1] === 'YMIN') min = Number(m[2]);
      else { spread = Math.max(spread, Number(m[2]) - min); frames += 1; }
    }
    return { blank: frames === 0 || spread < 10, frames, spread };
  } catch (e) { return { blank: true, frames: 0, spread: 0, error: String(e.message).split('\n')[0] }; }
}


// ---------------------------------------------------------------------------
// drive: run a journey, collect assertions, decide PASS / FAIL / INCONCLUSIVE
// ---------------------------------------------------------------------------
async function drive(journeyPath, label) {
  if (!journeyPath) throw new Error('usage: drive <journey.mjs> [--label before|after]');
  const run = runInfo();
  const name = path.basename(journeyPath, path.extname(journeyPath));
  const areaName = path.resolve(journeyPath).match(/[\\/]areas[\\/]([^\\/]+)[\\/]journeys[\\/]/)?.[1] ?? null;
  const outDir = path.join(run.dir, [areaName, label ? `${name}-${label}` : name].filter(Boolean).join('--'));
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const results = [];
  const record = (status, msg, detail) => { results.push({ status, msg, detail }); console.log(`${status.padEnd(12)} ${msg}${detail ? ` (${detail})` : ''}`); };
  let step = 0;

  let mod = null; let loadError = null;
  try { mod = await import(pathToFileURL(path.resolve(journeyPath)).href); } catch (e) { loadError = e; }
  // 'ui' (default): a page with video. 'http': requests only, logged to http.ndjson.
  const kind = mod?.kind ?? 'ui';
  const auth = makeAuth(run, { outDir, video: kind === 'ui' });
  // `export const role = '<role>'` opens the journey's main page logged in as that role
  // (web). as('<other role>') adds a page per extra user, each with its own video.
  const creds = kind === 'ui' && mod?.role ? await auth.credentials(mod.role).catch((e) => { loadError ??= e; return null; }) : null;

  let error = null;
  let session = null;
  if (kind === 'http') session = { page: null, close: async () => {}, video: async () => null };
  else {
    try { session = await openSession(run, { videoDir: outDir, creds, seed: mod?.seed }); }
    catch (e) { error = e; record('INCONCLUSIVE', 'app did not start', String(e.message ?? e).split('\n')[0]); }
  }
  let page = session?.page;
  if (creds && page) auth.adopt(mod.role, page);

  let network = null;
  if (session && APP.isolation.offline) {
    const probe = session.electronApp ? session.electronApp.evaluate(NETWORK_PROBE) : NETWORK_PROBE();
    network = await probe.catch((e) => `probe failed (${e.message})`);
    console.log(`network from the app: ${network}`);
    if (network === 'reached') record('INCONCLUSIVE', 'offline drive reached the network', 'drive only through this CLI');
  }
  // --app: the app that answers is the packaged one, not Electron running the checkout's bundle.
  if (session?.electronApp && PACKAGED_APP) {
    const where = await session.electronApp.evaluate(({ app }) => ({ packaged: app.isPackaged, exe: process.execPath, path: app.getAppPath() })).catch((e) => ({ error: e.message }));
    record(where.packaged === true && where.exe?.startsWith(`${PACKAGED_APP}/`) ? 'PASS' : 'FAIL', 'the drive runs the packaged app', JSON.stringify(where));
  }
  const assert = {
    ok: (cond, msg, detail) => record(cond ? 'PASS' : 'FAIL', msg, detail),
    equal: (actual, expected, msg) => record(actual === expected ? 'PASS' : 'FAIL', msg, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`),
    // Waits for a locator to show. A timeout is a FAIL: the user would not see it either.
    visible: async (locator, msg, timeout = 10000) => {
      try { await locator.waitFor({ state: 'visible', timeout }); record('PASS', msg); }
      catch { record('FAIL', msg, `not visible after ${timeout}ms`); }
    },
    hidden: async (locator, msg, timeout = 10000) => {
      try { await locator.waitFor({ state: 'hidden', timeout }); record('PASS', msg); }
      catch { record('FAIL', msg, `still visible after ${timeout}ms`); }
    },
    // The check could not be made (missing precondition, flaky source). Never a pass.
    inconclusive: (msg, detail) => record('INCONCLUSIVE', msg, detail),
  };
  const shot = async (label2) => {
    if (!page) return null;
    step += 1;
    const file = path.join(outDir, `${String(step).padStart(2, '0')}-${label2}.png`);
    // Finish fade-ins first: a dialog caught mid-animation looks transparent and unreadable.
    await page.screenshot({ path: file, animations: 'disabled' });
    return file;
  };
  const snapshot = async (label2) => {
    if (!page) return null;
    step += 1;
    const file = path.join(outDir, `${String(step).padStart(2, '0')}-${label2}.aria.yml`);
    fs.writeFileSync(file, await page.locator('body').ariaSnapshot());
    return file;
  };

  // Poll an observable end state (a queue drained, a webhook landed). Running out
  // of time is INCONCLUSIVE unless the last value is plainly wrong: assert on it after.
  const eventually = async (probe, { timeout = 30000, every = 500 } = {}) => {
    const end = Date.now() + timeout; let last;
    while (Date.now() < end) { last = await probe(); if (last) return last; await new Promise((r) => setTimeout(r, every)); }
    return last;
  };

  if (session && network !== 'reached') {
    try {
      if (loadError) throw loadError;
      const area = areaName ? (await loadAreas([areaName]))[0] : null;
      const ready = area ? await areaReady(run, area) : { ok: true };
      if (!ready.ok) record('INCONCLUSIVE', `area ${areaName} not ready`, ready.detail);
      else await mod.default({ page, as: auth.as, assert, shot, snapshot, eventually, run, tag: tagFor(run), outDir, electronApp: session.electronApp, relaunch: session.relaunch ? async () => { page = await session.relaunch(); return page; } : undefined, log: (m) => console.log(`  ${m}`) });
    } catch (e) {
      error = e;
      record('INCONCLUSIVE', 'journey stopped early', String(e.message ?? e).split('\n')[0]);
      await shot('error').catch(() => {});
    } finally {
      // Hold the end state so the video shows it, not just the trigger.
      if (page) await page.waitForTimeout(1000).catch(() => {});
    }
  }
  await auth.close();
  await session?.close().catch(() => {});

  // Extra users from as('<role>') record into video-<role>/; give each file a stable name.
  for (const d of fs.readdirSync(outDir).filter((f) => f.startsWith('video-'))) {
    const dir = path.join(outDir, d);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.webm') && f !== 'video.webm') fs.renameSync(path.join(dir, f), path.join(dir, 'video.webm'));
    }
  }

  // A UI drive without watchable video is not proof: a missing or one-color video turns
  // a PASS into INCONCLUSIVE. Unchecked (no ffmpeg) is reported, not judged. An HTTP
  // drive's evidence is http.ndjson instead.
  const videoFile = kind === 'ui' && session ? await session.video().catch(() => null) : null;
  const check = videoFile ? videoBlank(videoFile) : null;
  const video = { file: videoFile ? path.basename(videoFile) : null, ...(check ?? { blank: null }) };
  if (kind === 'ui') console.log(`video: ${video.file ?? 'none'}${check ? (check.blank ? ` BLANK (luma spread ${check.spread})` : ` ok (luma spread ${check.spread})`) : videoFile ? ' (not checked: no ffmpeg)' : ''}`);
  if (kind === 'ui' && session && !results.some((r) => r.status !== 'PASS') && results.length && (!videoFile || check?.blank)) {
    record('INCONCLUSIVE', 'video shows the drive', videoFile ? 'video is one flat color' : 'no video was recorded');
  }

  const verdict = results.some((r) => r.status === 'FAIL') ? 'FAIL'
    : (results.length === 0 || results.some((r) => r.status === 'INCONCLUSIVE')) ? 'INCONCLUSIVE'
    : 'PASS';
  const report = {
    journey: path.relative(REPO, path.resolve(journeyPath)), area: areaName, kind, label: label ?? null, verdict,
    app: (() => { const pk = packaged(); return pk ? { packaged: pk.app, executable: pk.executable, version: pk.version, bundleBuilt: new Date(fs.statSync(pk.bundle).mtimeMs).toISOString() } : { packaged: null, main: APP.bundle }; })(),
    commit: git(['rev-parse', 'HEAD']), dirty: !!git(['status', '--porcelain', '--untracked-files=no']),
    at: new Date().toISOString(), results, video, network, error: error ? String(error.stack ?? error) : null,
    files: fs.readdirSync(outDir),
  };
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`${verdict}  ${name}${label ? ` [${label}]` : ''}${PACKAGED_APP ? ` (packaged: ${PACKAGED_APP})` : ''}  evidence: ${outDir}`);
  return verdict;
}

async function oneShot(kind, target) {
  const run = runInfo();
  const session = await openSession(run);
  try {
    if (target) await session.page.goto(/^https?:/.test(target) ? target : new URL(target, APP.baseUrl).href);
    const stamp = Date.now();
    if (kind === 'screenshot') {
      const file = path.join(run.dir, `screenshot-${stamp}.png`);
      await session.page.screenshot({ path: file });
      console.log(file);
    } else {
      const file = path.join(run.dir, `snapshot-${stamp}.aria.yml`);
      fs.writeFileSync(file, await session.page.locator('body').ariaSnapshot());
      console.log(fs.readFileSync(file, 'utf8'));
      console.log(`saved: ${file}`);
    }
  } finally { await session.close(); }
}

function info() {
  const run = runInfo();
  console.log(JSON.stringify({
    repo: REPO, runId: run.id, runDir: run.dir, kind: APP.kind,
    pids: run.state.pids.map((p) => ({ ...p, alive: alive(p.pid) })),
    ports: APP.services.map((s) => ({ name: s.name, port: s.port, listeners: portPids(s.port) })),
  }, null, 2));
}

// ---------------------------------------------------------------------------
const [cmd, ...rest] = process.argv.slice(2);
const flag = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
const positional = rest.filter((a, i) => !a.startsWith('--') && !['--label', '--areas', '--app'].includes(rest[i - 1]));
const areaList = () => flag('--areas')?.split(',').map((a) => a.trim()).filter(Boolean);

// isolation.offline: commands that start the app re-run themselves inside the sandbox.
// Everything they spawn inherits it, including detached services. doctor --pre and
// installs stay outside, since they may need the network.
if (APP.isolation.offline && OFFLINE_COMMANDS.has(cmd) && process.env.VERIFY_OFFLINE !== '1') {
  if (process.platform !== 'darwin') {
    console.error('isolation.offline needs macOS sandbox-exec. Run without it, or wrap this CLI yourself (Linux: unshare -rn, then bring lo up).');
    process.exit(2);
  }
  const child = spawnSync('/usr/bin/sandbox-exec', ['-p', OFFLINE_PROFILE, process.execPath, fileURLToPath(import.meta.url), cmd, ...rest],
    { stdio: 'inherit', env: { ...process.env, VERIFY_OFFLINE: '1' } });
  process.exit(child.status ?? 2);
}

try {
  switch (cmd) {
    case 'launch': await launch(areaList()); break;
    case 'seed': await seedAreas(runInfo(), areaList()); break;
    case 'areas': await areasCmd(rest); break;
    case 'doctor': process.exitCode = (await doctor({ pre: rest.includes('--pre') })) ? 0 : 1; break;
    case 'drive': { const v = await drive(positional[0], flag('--label')); process.exitCode = v === 'PASS' ? 0 : v === 'FAIL' ? 1 : 2; break; }
    case 'screenshot': case 'snapshot': await oneShot(cmd, positional[0]); break;
    case 'info': info(); break;
    case 'cleanup': cleanup(); break;
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 27).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
      process.exitCode = cmd && cmd !== '--help' ? 1 : 0;
  }
} catch (e) {
  console.error(e.stack ?? e);
  process.exitCode = 1;
}
