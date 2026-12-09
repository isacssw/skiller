// Trial isolation (docs/product/plan.md section 1): every agent Skiller runs for an eval (drafting, a trial, a judge,
// a code check that runs the agent's code) runs inside macOS `sandbox-exec` with a profile built here, as
// verify-skiller's drives do. What it holds the process to:
//
// - Files: no reading the contents of anything under /Users (your home, its agent folders and repos, other
//   accounts), /Volumes, the temp folders, or the home Skiller manages; no writing anywhere but the trial's own
//   folder (and /dev/null, the terminal, xcrun's cache). The agent's own program folders are readable, never a
//   folder that holds a home.
// - Network: only the loopback ports the session is given (a trial's mock PR service and Skiller's proxy). SBPL's
//   "localhost" matches every address of this Mac, not just 127.0.0.1, so a rule for all ports would let the agent
//   reach any service on this Mac by its LAN address; naming the ports closes that. The model API is reached
//   through the proxy (`egressProxy`), which forwards only to the agent's API hosts and refuses everything else.
//   No DNS: names outside resolve nowhere.
// - Processes: no signalling or inspecting processes outside the sandbox.
//
// What it does not cover, said plainly: Mach services (the Keychain, launchd and other system services stay
// reachable, as they are to any process), ~/Library/Keychains for an agent that signs in through it (Claude Code:
// agents.ts `login`), reading system folders (/System, /usr, /Library, /etc), CPU, memory and
// disk use, and anything the agent's model provider does with what it is sent. It is a macOS mechanism: on Linux (and
// any other OS) Skiller has no sandbox yet, so it refuses to run a trial, a reference or an ACP agent rather than run
// one unsandboxed (`NO_SANDBOX`, docs/linux.md).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { createServer, connect, type Socket } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, isAbsolute, sep } from 'node:path';
import type { AcpLaunch } from '../agent/agents.ts';
import { findCommand, searchPath } from '../agent/agents.ts';
import { HERE, IS_MAC } from '../../lib/platform.ts';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
/** Names the sandbox in a run's manifest. Bump it when the profile changes. */
export const SANDBOX_VERSION = 'sandbox-exec/skiller-1';

export const sandboxAvailable = (): boolean => process.platform === 'darwin' && existsSync(SANDBOX_EXEC);

/**
 * What Skiller says when `sandboxAvailable()` is false, for each thing it then refuses. A Mac without sandbox-exec is
 * rare; on Linux there is no sandbox yet. Either way nothing runs unsandboxed instead.
 */
export const NO_SANDBOX = IS_MAC ? {
  trial: 'Skiller runs trials only inside macOS sandbox-exec, which this machine doesn\'t have.',
  reference: 'macOS sandbox-exec is not available, so the reference was not run.',
  acp: 'Skiller runs an ACP agent only inside macOS sandbox-exec, which this machine doesn\'t have.',
  draft: 'Skiller drafts with an ACP agent only inside macOS sandbox-exec, which this machine doesn\'t have.',
  blocked: 'This machine has no macOS sandbox-exec, so Skiller won\'t run anything.',
  notice: 'No macOS sandbox-exec here: runs are refused.',
} : {
  trial: 'Skiller doesn\'t run trials on Linux yet: it runs an agent only inside a sandbox, and it has none for Linux.',
  reference: 'Skiller has no sandbox for Linux yet, so the reference was not run.',
  acp: 'Skiller runs an ACP agent only inside a sandbox, and it has none for Linux yet. Draft with T3 Code instead.',
  draft: 'Skiller drafts with an ACP agent only inside a sandbox, and it has none for Linux yet. Draft with T3 Code instead.',
  blocked: 'Skiller has no sandbox for Linux yet, so it won\'t run anything here.',
  notice: 'No sandbox on Linux yet: runs are refused.',
};

const real = (path: string): string => { try { return realpathSync(path); } catch { return path; } };
const quote = (path: string): string => `"${path.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const regexQuote = (path: string): string => path.replace(/[.*+?^${}()|[\]\\/"]/g, '\\$&');

/** The account's own home, from the user database: a drive or a test may point HOME at a fake one. */
const accountHome = (): string => real(userInfo().homedir || homedir());

export type SandboxSpec = {
  /** The one folder the process may write, and read in full. */
  workdir: string;
  /** Homes whose contents are denied on top of /Users: the home Skiller manages. */
  protect: string[];
  /** Folders the process may read although they sit under a denied one: the agent's program files. */
  readable: string[];
  /** The loopback ports it may connect to. None: no network at all. */
  ports?: number[];
};

/** The folders the sandbox denies reads of. */
const deniedRoots = (protect: string[]): string[] =>
  [...new Set(['/Users', '/Volumes', '/private/tmp', real(tmpdir()), accountHome(), ...protect.map(real)])];

/** The sandbox-exec profile (SBPL; the last rule that matches wins). */
function sandboxProfile({ workdir, protect, readable, ports = [] }: SandboxSpec): string {
  const work = real(workdir);
  const temp = real(tmpdir());
  return [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    ...[...new Set(ports)].filter((p) => Number.isInteger(p) && p > 0 && p < 65536).map((p) => `(allow network-outbound (remote ip "localhost:${p}"))`),
    `(deny file-read-data file-write* ${deniedRoots(protect).map((p) => `(subpath ${quote(p)})`).join(' ')})`,
    ...(readable.length ? [`(allow file-read-data ${readable.map((p) => `(subpath ${quote(real(p))})`).join(' ')})`] : []),
    '(deny file-write*)',
    `(allow file-write* (subpath ${quote(work)}) (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (regex #"^/dev/tty") (regex #"^/dev/fd/") (regex #"^${regexQuote(temp)}/xcrun_db"))`,
    `(allow file-read-data (subpath ${quote(work)}))`,
    '(deny signal (target others))',
    '(deny process-info* (target others))',
    '',
  ].join('\n');
}

/** A folder is never readable if it is, or holds, a home the sandbox protects. */
function safeDir(dir: string, protect: string[]): boolean {
  const homes = [accountHome(), ...protect.map(real)];
  return dir !== '/' && !homes.some((h) => h === dir || h.startsWith(`${dir}/`));
}

/**
 * The program folders a launch needs to read: the command's install folder, Node's (for a script run by Node), and
 * the folder of each script it is given by path. Each is the file's folder's parent where that holds no home.
 */
export function programDirs(launch: AcpLaunch, protect: string[]): string[] {
  const files = [launch.command, ...launch.args.filter((a) => isAbsolute(a) && existsSync(a) && statSync(a).isFile())];
  const node = findCommand('node', searchPath());
  if (node) files.push(node);
  if (!process.versions.electron) files.push(process.execPath);
  const dirs = new Set<string>();
  for (const file of files) {
    const path = real(file);
    // A command installed with npm (npx, a prefix, a global install) loads its dependencies from the node_modules
    // folder it sits in, beside its own package: that whole folder, not only the package's.
    const modules = path.indexOf(`${sep}node_modules${sep}`);
    const installRoot = modules === -1 ? null : path.slice(0, modules + `${sep}node_modules`.length);
    const parent = dirname(dirname(path));
    if (installRoot && safeDir(installRoot, protect)) dirs.add(installRoot);
    else if (safeDir(parent, protect)) dirs.add(parent);
    else if (safeDir(dirname(path), protect)) dirs.add(dirname(path));
  }
  for (const dir of launch.readable ?? []) dirs.add(dir);
  return [...dirs];
}

/** The Node that runs tests in a sandbox: this one, or in the app (Electron) the one on the search path. */
export const nodeBinary = (): string => (process.versions.electron ? findCommand('node', searchPath()) ?? 'node' : process.execPath);

/** The launch run inside the sandbox. */
const sandboxed = (launch: AcpLaunch, spec: SandboxSpec): AcpLaunch => ({
  command: SANDBOX_EXEC,
  args: ['-p', sandboxProfile(spec), launch.command, ...launch.args],
  env: launch.env,
});

/** Starts a sandboxed launch in `cwd`, in a process group of its own (so a cancel stops everything it started). */
export const spawnSandboxed = (launch: AcpLaunch, spec: SandboxSpec, cwd: string): ChildProcess => {
  const inner = sandboxed(launch, spec);
  return spawn(inner.command, inner.args, { cwd, env: inner.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
};

/** Runs a command in the sandbox and gives back its exit code and output (a code check, a CI run). */
export function runSandboxed(command: string, args: string[], { cwd, env, spec, timeoutMs = 60_000 }: { cwd: string; env: Record<string, string>; spec: SandboxSpec; timeoutMs?: number }): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const launch = { command, args, env };
    const inner = sandboxed(launch, { ...spec, readable: [...spec.readable, ...programDirs(launch, spec.protect)] });
    const child = spawn(inner.command, inner.args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let output = '';
    const keep = (chunk: Buffer): void => { output = `${output}${chunk.toString()}`.slice(-20_000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => { try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, timeoutMs);
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: null, output: error.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, output }); });
  });
}

/** The minimal environment a sandboxed process gets: none of Skiller's own. */
export function sandboxEnv(workHome: string, workTmp: string, extra: Record<string, string> = {}): Record<string, string> {
  const node = findCommand('node', searchPath());
  const path = [...new Set([...(node ? [dirname(node)] : []), ...(process.versions.electron ? [] : [dirname(process.execPath)]), '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin', '/usr/local/bin'])].join(':');
  // Claude Code keeps its own temp folder in /tmp/claude-<uid>, outside the sandbox's writable folder, unless told.
  return { HOME: workHome, TMPDIR: workTmp, CLAUDE_CODE_TMPDIR: workTmp, PATH: path, LANG: process.env.LANG ?? 'en_US.UTF-8', USER: process.env.USER ?? 'skiller', GIT_CONFIG_NOSYSTEM: '1', ...extra };
}

/** One connection the proxy refused or allowed. */
export type EgressEvent = { at: string; target: string; allowed: boolean };

/**
 * A CONNECT proxy on loopback that forwards only to `allow` (hosts, on port 443) and refuses everything else
 * before resolving a name. The sandbox allows loopback only, so this is the one way out, and only to the model API.
 */
export async function egressProxy(allow: string[], onEvent: (event: EgressEvent) => void = () => {}): Promise<{ url: string; close: () => Promise<void> }> {
  const hosts = new Set(allow.map((h) => h.toLowerCase()));
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    sockets.add(client);
    client.on('close', () => sockets.delete(client));
    client.on('error', () => {});
    client.once('data', (chunk) => {
      const line = chunk.toString('latin1').split('\r\n')[0] ?? '';
      const m = /^CONNECT ([^\s:]+):(\d+) HTTP\/1\.[01]$/i.exec(line);
      const target = m ? `${m[1]}:${m[2]}` : line.split(' ').slice(0, 2).join(' ');
      const ok = m !== null && hosts.has((m[1] ?? '').toLowerCase()) && m[2] === '443';
      onEvent({ at: new Date().toISOString(), target, allowed: ok });
      if (!ok || !m) { client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n'); return; }
      const upstream = connect(443, m[1] ?? '', () => {
        client.write('HTTP/1.1 200 Connection established\r\n\r\n');
        upstream.pipe(client);
        client.pipe(upstream);
      });
      sockets.add(upstream);
      upstream.on('close', () => sockets.delete(upstream));
      upstream.on('error', () => client.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }),
  };
}

/** What the sandbox holds a trial to, and what it doesn't, in words for Settings, Test draft and Approve. */
export const SANDBOX_COVERS = [
  'No reading your home folder (its agent folders and repos), other accounts\' homes, /Volumes or the temp folders',
  'No writing anywhere but the trial\'s own folder',
  `Network only to the trial's mock PR service and Skiller's proxy on ${HERE}; the proxy reaches the model API and nothing else`,
  'No signalling or inspecting your other processes',
];
export const SANDBOX_GAPS = [
  'Mach services such as the Keychain stay reachable; an agent that signs in through the Keychain (Claude Code) can also read your Keychains folder',
  'System folders (/System, /usr, /Library, /etc) stay readable',
  'CPU, memory and disk use are not limited',
  'What the model provider does with what it is sent',
];
