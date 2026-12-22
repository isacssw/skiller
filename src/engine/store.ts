// Skiller's own data under `<home>/.skiller/`: the lock (what Skiller installed and where each skill's one copy
// lives), settings, and the history of actions. JSON, written atomically (temp file + rename). Every read goes
// through a guard: a broken file reads as empty, never as trusted data.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isBoolean, isRecord, isString, isStringOrNull, readJsonOrNull } from '../lib/guards.ts';
import { isDestination, type Destination } from './agents.ts';
import type { Provenance } from './model.ts';
import { TOOL_SKILL_KINDS, type Settings } from './types.ts';

export const skillerDir = (home: string): string => join(home, '.skiller');
export const sourcesDir = (home: string): string => join(skillerDir(home), 'sources');

/** Writes text through a temp file and a rename, so a reader never sees half a file. */
export function writeTextAtomic(path: string, text: string, mode = 0o666): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, text, { mode });
  renameSync(tmp, path);
}

export const writeJsonAtomic = (path: string, value: unknown): void => writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`);

/** For what comes from the session logs: only you can read the file, as only you can read the logs. */
export const writePrivateJson = (path: string, value: unknown): void => writeTextAtomic(path, `${JSON.stringify(value)}\n`, 0o600);

// --- Lock

/** One install Skiller made: a link (or a copy) at `path` in a destination folder. */
type LockInstall = { dest: Destination; path: string; how: 'link' | 'copy' };

/** A skill Skiller manages. `owned`: Skiller made its source folder (created or added), so it may move it to the Trash. */
export type LockEntry = { name: string; source: string; owned: boolean; provenance: Provenance; installs: LockInstall[]; addedAt: string };

export type Lock = Record<string, LockEntry>;

const isProvenance = (v: unknown): v is Provenance =>
  isRecord(v) && (
    (v.kind === 'github' && isString(v.url)) || v.kind === 'local' || (v.kind === 'plugin' && isString(v.name)) || (v.kind === 'team' && isString(v.team)));

const isLockInstall = (v: unknown): v is LockInstall =>
  isRecord(v) && isDestination(v.dest) && isString(v.path) && (v.how === 'link' || v.how === 'copy');

const isLockEntry = (v: unknown): v is LockEntry =>
  isRecord(v) && isString(v.name) && isString(v.source) && isBoolean(v.owned) && isProvenance(v.provenance)
  && Array.isArray(v.installs) && v.installs.every(isLockInstall) && isString(v.addedAt);

const isLockFile = (v: unknown): v is { version: 1; skills: Record<string, unknown> } => isRecord(v) && v.version === 1 && isRecord(v.skills);

const lockPath = (home: string): string => join(skillerDir(home), 'lock.json');

export function readLock(home: string): Lock {
  const file = readJsonOrNull(lockPath(home), isLockFile);
  const lock: Lock = {};
  for (const [name, entry] of Object.entries(file?.skills ?? {})) if (isLockEntry(entry) && entry.name === name) lock[name] = entry;
  return lock;
}

export const writeLock = (home: string, lock: Lock): void => writeJsonAtomic(lockPath(home), { version: 1, skills: lock });

// --- Settings

const settingsPath = (home: string): string => join(skillerDir(home), 'settings.json');

export function readSettings(home: string): Settings {
  const file = readJsonOrNull(settingsPath(home), isRecord);
  const kinds: unknown = file?.toolSkills;
  return {
    newSkillFolder: isStringOrNull(file?.newSkillFolder) ? file.newSkillFolder : null,
    keptClashes: Array.isArray(file?.keptClashes) ? file.keptClashes.filter(isString) : [],
    toolSkills: Array.isArray(kinds) ? TOOL_SKILL_KINDS.filter((k) => kinds.includes(k)) : [],
  };
}

export const writeSettings = (home: string, settings: Settings): void => writeJsonAtomic(settingsPath(home), settings);

/** `<home>/.skiller/git-mirrors.json`: repository URL → a local git URL to fetch instead (tests and offline drives). */
export function readMirrors(home: string): Record<string, string> {
  const file = readJsonOrNull(join(skillerDir(home), 'git-mirrors.json'), isRecord);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(file ?? {})) if (isString(v)) out[k.replace(/\/+$/, '').replace(/\.git$/, '')] = v;
  return out;
}
