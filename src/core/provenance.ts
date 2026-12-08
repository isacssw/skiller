import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import type { GitInfo } from './types.ts';

export type LockEntry = { name: string; source: string; sourceUrl?: string; skillPath?: string };
export type PluginEntry = { plugin: string; installPath: string; version?: string; commit?: string };

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function git(root: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', ['--no-optional-locks', '-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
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
  const roots = new Map<string, { remote?: string; commit?: string } | null>();
  return (dir) => {
    let current = dir;
    while (!existsSync(join(current, '.git'))) {
      const parent = dirname(current);
      if (parent === current) return undefined;
      current = parent;
    }
    let info = roots.get(current);
    if (info === undefined) {
      const remote = git(current, ['remote', 'get-url', 'origin']);
      const commit = git(current, ['rev-parse', 'HEAD']);
      info = commit ? { remote, commit } : null;
      roots.set(current, info);
    }
    if (!info) return undefined;
    const rel = relative(current, dir).split(sep).join('/') || '.';
    const dirty = (git(current, ['status', '--porcelain', '--', rel]) ?? '') !== '';
    return { root: current, remote: info.remote, commit: info.commit, dirty };
  };
}
