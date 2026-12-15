import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { isRecord } from '../lib/guards.ts';
import type { GitInfo } from './types.ts';

export type LockEntry = { name: string; source: string; sourceUrl?: string; skillPath?: string };
export type PluginEntry = { plugin: string; installPath: string; version?: string; commit?: string };

/** A JSON file's value, or undefined when it is missing or not JSON. */
export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** `~/.agents/.skill-lock.json`, written by the `skills` installer. */
export function readSkillLock(home: string): Map<string, LockEntry> {
  const out = new Map<string, LockEntry>();
  const json = readJson(join(home, '.agents/.skill-lock.json'));
  if (!isRecord(json) || !isRecord(json.skills)) return out;
  for (const [name, raw] of Object.entries(json.skills)) {
    if (!isRecord(raw)) continue;
    const source = str(raw.source);
    if (!source) continue;
    out.set(name, { name, source, sourceUrl: str(raw.sourceUrl), skillPath: str(raw.skillPath) });
  }
  return out;
}

/** `~/.claude/plugins/installed_plugins.json`. */
export function readClaudePlugins(home: string): PluginEntry[] {
  const json = readJson(join(home, '.claude/plugins/installed_plugins.json'));
  if (!isRecord(json) || !isRecord(json.plugins)) return [];
  const out: PluginEntry[] = [];
  for (const [plugin, list] of Object.entries(json.plugins)) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (!isRecord(raw)) continue;
      const installPath = str(raw.installPath);
      if (installPath) out.push({ plugin, installPath, version: str(raw.version), commit: str(raw.gitCommitSha) });
    }
  }
  return out;
}

function gitRaw(root: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch {
    return undefined;
  }
}

function git(root: string, args: string[]): string | undefined {
  return gitRaw(root, args)?.trim();
}

type RepoDirty = { prefixes: Set<string>; subtrees: Set<string> };
type RepoInfo = { remote?: string; commit?: string; dirty: Map<string, RepoDirty> };

function parsePorcelainZ(raw: string | undefined): RepoDirty {
  const prefixes = new Set<string>();
  const subtrees = new Set<string>();
  if (!raw) return { prefixes, subtrees };
  const add = (entryPath: string): void => {
    const isDir = entryPath.endsWith('/');
    const clean = isDir ? entryPath.slice(0, -1) : entryPath;
    if (!clean) return;
    prefixes.add('.');
    if (isDir) subtrees.add(clean);
    let cur = clean;
    while (cur && !prefixes.has(cur)) {
      prefixes.add(cur);
      const slash = cur.lastIndexOf('/');
      cur = slash === -1 ? '' : cur.slice(0, slash);
    }
  };
  const tokens = raw.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token || token.length < 4) continue;
    const x = token[0];
    const y = token[1];
    add(token.slice(3));
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      i++;
      const orig = tokens[i];
      if (orig) add(orig);
    }
  }
  return { prefixes, subtrees };
}

function isDirty(dirty: RepoDirty, rel: string): boolean {
  if (dirty.prefixes.has(rel)) return true;
  if (dirty.subtrees.size === 0 || rel === '.') return false;
  let cur = rel;
  for (;;) {
    const slash = cur.lastIndexOf('/');
    if (slash === -1) return false;
    cur = cur.slice(0, slash);
    if (dirty.subtrees.has(cur)) return true;
  }
}

/** git@github.com:owner/repo.git and https://github.com/owner/repo.git both become https://github.com/owner/repo. */
export function webUrl(remote: string): string {
  const ssh = /^git@([^:]+):(.+?)(\.git)?$/.exec(remote);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  return remote.replace(/\.git$/, '');
}

/** Finds the git checkout that holds a folder: the nearest parent with a `.git` entry. */
export function createGitLookup(): (dir: string) => GitInfo | undefined {
  const dirToRoot = new Map<string, string | null>();
  const roots = new Map<string, RepoInfo | null>();

  const findRoot = (dir: string): string | null => {
    let current = dir;
    const visited: string[] = [];
    let found: string | null = null;
    for (;;) {
      const cached = dirToRoot.get(current);
      if (cached !== undefined) {
        found = cached;
        break;
      }
      visited.push(current);
      if (existsSync(join(current, '.git'))) {
        found = current;
        break;
      }
      const parent = dirname(current);
      if (parent === current) {
        found = null;
        break;
      }
      current = parent;
    }
    for (const v of visited) dirToRoot.set(v, found);
    return found;
  };

  return (dir) => {
    const root = findRoot(dir);
    if (!root) return undefined;
    let info = roots.get(root);
    if (info === undefined) {
      const remote = git(root, ['remote', 'get-url', 'origin']);
      const commit = git(root, ['rev-parse', 'HEAD']);
      info = commit ? { remote, commit, dirty: new Map() } : null;
      roots.set(root, info);
    }
    if (!info) return undefined;
    const rel = relative(root, dir).split(sep).join('/') || '.';
    // One status per top-level folder of the repository that holds skills: a repository at the home folder walks
    // ~/.claude, not all of home, and a catalog of plugins/<p>/skills/<s> still runs one status.
    const slash = rel.indexOf('/');
    const scope = slash === -1 ? '.' : rel.slice(0, slash);
    let dirty = info.dirty.get(scope);
    if (dirty === undefined) {
      dirty = parsePorcelainZ(gitRaw(root, ['status', '--porcelain', '-z', '--', scope]));
      info.dirty.set(scope, dirty);
    }
    return { root, remote: info.remote, commit: info.commit, dirty: isDirty(dirty, rel) };
  };
}
