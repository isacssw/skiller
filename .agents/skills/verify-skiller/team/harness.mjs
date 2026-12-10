// What the team journeys share: a `skiller server` with its own home in the run folder, run in the foreground on
// loopback (`node src/cli.ts server …`, HOME set to that home), a second Mac (peer.mjs), and Connect in the app.
// Nothing outside the run folder; no network beyond loopback.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '../../../..');
const CLI = path.join(REPO, 'src/cli.ts');
const PEER = path.join(HERE, 'peer.mjs');
const SERVER_AT = path.join(HERE, 'server-at.mjs');

/** A clean folder inside the run folder, refusing anything outside it. */
export function freshDir(run, name) {
  const dir = path.join(run.dir, name);
  if (!dir.startsWith(`${run.dir}/`)) throw new Error(`refusing to use ${dir}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// NODE_OPTIONS and VERIFY_PERSONA pass through so a recorded drive's server and second Mac use the same neutral account
// (flows/persona-shim.mjs) as the app.
export const envFor = (home) => ({
  HOME: home, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? '/tmp', LANG: process.env.LANG ?? 'en_US.UTF-8', USER: process.env.USER ?? 'verify',
  ...(process.env.VERIFY_PERSONA ? { VERIFY_PERSONA: process.env.VERIFY_PERSONA, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '' } : {}),
});

/**
 * The team server at `home`: `cli(...args)` runs `skiller server <args> --home <home> --json`; `start()` runs it (or,
 * with `protocol`, the same server speaking another team protocol), `stop()` stops it. The port is kept across restarts.
 */
export function teamServer(run, home, logName = 'team-server.log') {
  let child;
  let port = 0;
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [CLI, 'server', ...args, '--home', home, '--json'], { env: envFor(home), encoding: 'utf8' }));
  const start = async ({ protocol } = {}) => {
    const out = fs.openSync(path.join(run.dir, logName), 'a');
    const args = protocol ? [SERVER_AT, home, String(port), String(protocol)] : [CLI, 'server', 'run', '--home', home, '--listen', '127.0.0.1', '--port', String(port)];
    child = spawn(process.execPath, args, { env: envFor(home), stdio: ['ignore', out, out] });
    run.state?.pids?.push({ name: 'skiller-server', pid: child.pid });
    for (let i = 0; i < 100; i++) {
      const s = cli('status');
      if (s.running) { port = s.running.port; return port; }
      await new Promise((r) => { setTimeout(r, 100); });
    }
    throw new Error('skiller server did not start');
  };
  const stop = async () => {
    if (!child || child.exitCode !== null) return;
    const exited = new Promise((r) => { child.once('exit', r); });
    child.kill('SIGTERM');
    await exited;
    if (run.state?.pids) run.state.pids = run.state.pids.filter((p) => p.pid !== child.pid);
  };
  return { cli, start, stop, get port() { return port; }, get address() { return `127.0.0.1:${port}`; } };
}

/** A second Mac: one engine operation per run (team/peer.mjs) on its own home. */
export const peerAt = (home) => (...args) => JSON.parse(execFileSync(process.execPath, [PEER, home, ...args], { env: envFor(home), encoding: 'utf8' }));

/** Connect in the app: Settings › Team › Connect to a team…, the address and a code for `member`, the three words, They match. */
export async function connectApp({ page, assert, server, member, shot }) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Team' }).click();
  await page.getByRole('region', { name: 'Team' }).getByRole('button', { name: 'Connect to a team…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect to a team' });
  const code = server.cli('pair', '--member', member, '--no-wait');
  await dialog.getByLabel('Server address').fill(server.address);
  await dialog.getByLabel('Pairing code').fill(code.code);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await assert.visible(dialog.getByTestId('pair-words').filter({ hasText: code.words.join(' · ') }), `connecting as ${member}: the Mac shows the server's three words`);
  if (shot) await shot(`connect-words-${member}`);
  await dialog.getByRole('button', { name: 'They match' }).click();
  await assert.hidden(dialog, `paired as ${member}`);
  return code;
}
