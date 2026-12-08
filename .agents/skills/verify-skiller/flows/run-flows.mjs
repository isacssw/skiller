#!/usr/bin/env node
// Runs every user flow as an end-to-end test and a screen recording, in a neutral sandbox, and writes the tester's
// pack: use cases, videos, GIFs, key screenshots, e2e results.
//
//   node .agents/skills/verify-skiller/flows/run-flows.mjs [--out <dir>] [--fast] [--only 03,07] [--skip-sync]
//
// Before it runs anything: `pnpm install` and `pnpm app:build` in this checkout.
//
// The sandbox (/tmp/skiller-flows): a copy of this checkout (no .git, no release/), a copy of this Node, and a PATH
// with only ffmpeg, git and aerospace on it. Each drive gets a scratch HOME seeded by the flow (demo-home.mjs), a
// neutral account (VERIFY_PERSONA: user "tester" on "demo-mac") in the app and in every Node process it starts, and
// no network but loopback (control-skiller.mjs's offline profile). Nothing reads or writes the real home.
// FLOW_FORBIDDEN lists the real user name, machine name, git identity and home folder; every step checks the screen
// for them (lib.mjs), and this script checks every file it writes. The list itself is never written anywhere.
//
// --fast: no pauses, captions only (FLOW_PACE=0), for a quick e2e pass. --out: the pack (default
// ~/Desktop/skiller-user-flows). --only: flow ids. --skip-sync: reuse the sandbox copy as it is. --ocr-only: re-run
// the frame check on the pack's videos.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
const WORLD = '/tmp/skiller-flows';
const COPY = path.join(WORLD, 'skiller');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const OUT = path.resolve(opt('--out') ?? path.join(os.homedir(), 'Desktop/skiller-user-flows'));
const FAST = args.includes('--fast');
const ONLY = opt('--only')?.split(',').map((s) => s.trim()) ?? null;

// What must never appear: computed here from the real account, kept in memory and in the drives' env only.
const gitConfig = (key) => { try { return execFileSync('git', ['config', key], { cwd: REPO, encoding: 'utf8' }).trim(); } catch { return ''; } };
const real = os.userInfo();
const FORBIDDEN = [...new Set([
  real.username, real.homedir, os.hostname(), os.hostname().split('.')[0],
  gitConfig('user.name'), gitConfig('user.email'), gitConfig('user.email').split('@')[0], '/Users/',
  // Anything else private (other machine names, say), comma-separated, from the environment only.
  ...(process.env.FLOW_FORBIDDEN_EXTRA ?? '').split(',').map((s) => s.trim()),
].filter((s) => s && s.length >= 3))];
const PERSONA = { username: 'tester', hostname: 'demo-mac', homedir: path.join(WORLD, 'account') };

function sync() {
  fs.mkdirSync(path.join(WORLD, 'bin'), { recursive: true });
  for (const d of ['account', 'runner-home', 'tmp']) fs.mkdirSync(path.join(WORLD, d), { recursive: true });
  execFileSync('rsync', ['-a', '--delete', '--exclude', '.git', '--exclude', 'release', `${REPO}/`, `${COPY}/`]);
  const node = path.join(WORLD, 'bin/node');
  if (!fs.existsSync(node) || fs.statSync(node).size !== fs.statSync(process.execPath).size) fs.copyFileSync(process.execPath, node);
  fs.chmodSync(node, 0o755);
  for (const tool of ['ffmpeg', 'aerospace']) {
    const at = (() => { try { return execFileSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
    const link = path.join(WORLD, 'bin', tool);
    fs.rmSync(link, { force: true });
    if (at) fs.symlinkSync(at, link);
  }
}

const flowFiles = () => fs.readdirSync(HERE).filter((f) => /^\d\d-.*\.mjs$/.test(f)).sort()
  .filter((f) => !ONLY || ONLY.includes(f.slice(0, 2)));

/** One drive in the sandbox. Resolves to { verdict, log, outDir }. */
function drive(file, runId) {
  const env = {
    PATH: `${WORLD}/bin:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: path.join(WORLD, 'runner-home'), TMPDIR: path.join(WORLD, 'tmp'),
    USER: PERSONA.username, LOGNAME: PERSONA.username, LANG: 'en_US.UTF-8', RUN_ID: runId,
    VERIFY_PERSONA: JSON.stringify(PERSONA), NODE_OPTIONS: `--import ${path.join(COPY, '.agents/skills/verify-skiller/flows/persona-shim.mjs')}`,
    FLOW_FORBIDDEN: JSON.stringify(FORBIDDEN), FLOW_PACE: FAST ? '0' : '1', VERIFY_AEROSPACE_WORKSPACE: '9',
    // The app keeps 1440×900; the caption band (lib.mjs BAND) sits under it.
    VERIFY_VIEWPORT: '1440x996',
  };
  return new Promise((resolve) => {
    const child = spawn(path.join(WORLD, 'bin/node'), ['.agents/skills/verify-skiller/control-skiller.mjs', 'drive', `.agents/skills/verify-skiller/flows/${file}`, '--label', 'rec'],
      { cwd: COPY, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (d) => { log += d; process.stdout.write(d); });
    child.stderr.on('data', (d) => { log += d; process.stderr.write(d); });
    child.on('exit', (code) => {
      const verdict = code === 0 ? 'PASS' : code === 1 ? 'FAIL' : 'INCONCLUSIVE';
      const outDir = `/tmp/skiller-${runId}/${path.basename(file, '.mjs')}-rec`;
      resolve({ verdict, log, outDir });
    });
  });
}

const scrub = (text) => {
  let out = text.replaceAll(COPY, '<checkout>').replaceAll(WORLD, '<sandbox>');
  for (const f of FORBIDDEN) out = out.split(f).join('<redacted>');
  return out;
};
const leaks = (text) => FORBIDDEN.filter((f) => text.toLowerCase().includes(f.toLowerCase()));

// The pixels too: Vision OCR (ocr-frames.swift, compiled once into the sandbox) on a frame every 2 s and on every
// screenshot. Returns the forbidden strings it read, if any, and how many frames it read.
function compileOcr() {
  const bin = path.join(WORLD, 'bin/ocr-frames');
  const src = path.join(HERE, 'ocr-frames.swift');
  if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs) execFileSync('swiftc', ['-O', '-o', bin, src]);
  return bin;
}
function ocrCheck(video, pngs) {
  const dir = fs.mkdtempSync(path.join(WORLD, 'tmp', 'ocr-'));
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-vf', 'fps=0.5', path.join(dir, 'f%04d.png')]);
    const frames = [...fs.readdirSync(dir).map((f) => path.join(dir, f)), ...pngs];
    let text = '';
    for (let i = 0; i < frames.length; i += 40) text += execFileSync(OCR, frames.slice(i, i + 40), { encoding: 'utf8', maxBuffer: 64 << 20 });
    // Only what was read off the pixels, not ocr-frames' own "==> <file>" headers.
    text = text.split('\n').filter((line) => !line.startsWith('==> ')).join('\n');
    // OCR drops spaces and slashes now and then; compare without them too.
    const squash = (s) => s.toLowerCase().replace(/[\s/]/g, '');
    const hits = FORBIDDEN.filter((f) => text.toLowerCase().includes(f.toLowerCase()) || (f !== '/Users/' && squash(f).length >= 4 && squash(text).includes(squash(f))));
    return { frames: frames.length, leaks: hits.length };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function gif(video, file) {
  // A quick preview: 3× speed, 4 frames a second, 720 px wide, one palette.
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-filter_complex',
    'setpts=PTS/3,fps=4,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', file]);
}
const duration = (video) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video], { encoding: 'utf8' }).trim());

function useCaseMd(file, uc) {
  const list = (items, ordered) => items.map((s, i) => `${ordered ? `${i + 1}.` : '-'} ${s}`).join('\n');
  return `# ${uc.id} · ${uc.title}

**Who:** ${uc.who}

**Goal:** ${uc.goal}

${uc.preconditions ? `**Before you start:** ${uc.preconditions}\n\n` : ''}## Steps

${list(uc.steps, true)}

## Expected result

${list(uc.expected)}

## What a tester should check

${list(uc.checks)}

---
Video: [../videos/${slug(file)}.mp4](../videos/${slug(file)}.mp4) · Preview: [../gifs/${slug(file)}.gif](../gifs/${slug(file)}.gif) · Screenshots: [../screenshots/${slug(file)}/](../screenshots/${slug(file)}/) · Test: \`.agents/skills/verify-skiller/flows/${file}\`
`;
}
const slug = (file) => path.basename(file, '.mjs');

// ---------------------------------------------------------------------------
if (!args.includes('--skip-sync')) sync();
if (!fs.existsSync(path.join(COPY, 'app/out/main/index.mjs'))) { console.error('build first: pnpm app:build'); process.exit(1); }
const OCR = FAST ? null : compileOcr();
// --ocr-only: re-read the frames of the videos already in the pack, update results.json, and stop.
if (args.includes('--ocr-only')) {
  const resultsFile = path.join(OUT, 'e2e/results.json');
  const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
  for (const entry of Object.values(results.flows)) {
    const video = path.join(OUT, 'videos', `${slug(entry.file)}.mp4`);
    if (!fs.existsSync(video)) continue;
    const shots = path.join(OUT, 'screenshots', slug(entry.file));
    entry.ocr = ocrCheck(video, fs.existsSync(shots) ? fs.readdirSync(shots).map((f) => path.join(shots, f)) : []);
    console.log(`${entry.id} OCR: ${entry.ocr.frames} frames, ${entry.ocr.leaks ? 'PERSONAL INFO' : 'clean'}`);
    if (entry.ocr.leaks) process.exitCode = 3;
  }
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));
  process.exit();
}
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const runId = `flows-${stamp}`;
for (const d of ['use-cases', 'videos', 'gifs', 'screenshots', 'e2e']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

const resultsFile = path.join(OUT, 'e2e/results.json');
const previous = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : { flows: {} };
const results = { ...previous, mode: FAST ? 'fast (no pauses)' : 'recorded', runAt: new Date().toISOString() };
for (const file of flowFiles()) {
  const mod = await import(pathToFileURL(path.join(HERE, file)).href);
  const uc = mod.useCase;
  fs.writeFileSync(path.join(OUT, 'use-cases', `${slug(file)}.md`), useCaseMd(file, uc));
  const started = Date.now();
  const { verdict, log, outDir } = await drive(file, runId);
  const report = fs.existsSync(path.join(outDir, 'report.json')) ? JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8')) : null;
  const entry = {
    id: uc.id, title: uc.title, file, verdict, seconds: Math.round((Date.now() - started) / 1000),
    checks: (report?.results ?? []).map((r) => ({ status: r.status, check: scrub(r.msg), detail: r.detail ? scrub(String(r.detail)) : undefined })),
    network: report?.network ?? null, error: report?.error ? scrub(report.error.split('\n')[0]) : null,
  };
  fs.writeFileSync(path.join(OUT, 'e2e', `${slug(file)}.log`), scrub(log));
  const video = path.join(outDir, 'video.mp4');
  if (!FAST && fs.existsSync(video)) {
    fs.copyFileSync(video, path.join(OUT, 'videos', `${slug(file)}.mp4`));
    entry.videoSeconds = Math.round(duration(video));
    try { gif(video, path.join(OUT, 'gifs', `${slug(file)}.gif`)); } catch (e) { entry.gifError = String(e.message).split('\n')[0]; }
    const shots = path.join(OUT, 'screenshots', slug(file));
    fs.rmSync(shots, { recursive: true, force: true });
    fs.mkdirSync(shots, { recursive: true });
    for (const png of fs.readdirSync(outDir).filter((f) => f.endsWith('.png'))) fs.copyFileSync(path.join(outDir, png), path.join(shots, png));
    try { entry.ocr = ocrCheck(video, fs.readdirSync(shots).map((f) => path.join(shots, f))); } catch (e) { entry.ocr = { error: String(e.message).split("\n")[0] }; }
    if (entry.ocr.leaks) console.error(`PRIVACY: OCR read personal info in ${slug(file)}'s frames`);
  }
  results.flows[uc.id] = entry;
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));
}

// Nothing personal in anything written: every text file in the pack.
const bad = [];
const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(md|json|log|txt)$/.test(e.name) && leaks(fs.readFileSync(p, 'utf8')).length) bad.push(path.relative(OUT, p)); } };
walk(OUT);
const all = Object.values(results.flows);
console.log(`\n${all.filter((f) => f.verdict === 'PASS').length}/${all.length} flows PASS`);
for (const f of all) console.log(`${f.verdict.padEnd(12)} ${f.id} ${f.title}`);
const ocrLeaks = all.filter((f) => f.ocr?.leaks).map((f) => f.id);
if (ocrLeaks.length) { console.error(`PRIVACY: OCR read personal info in ${ocrLeaks.join(', ')}`); process.exitCode = 3; }
if (bad.length) { console.error(`PRIVACY: personal info in ${bad.join(', ')}`); process.exitCode = 3; }
