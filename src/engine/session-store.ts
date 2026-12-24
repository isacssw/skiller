// What Skiller keeps about sessions under `<home>/.skiller/`, both private to this computer:
// - `session-cache.json`: what each log said, so an unchanged one is not read again. It keeps where a prompt is in the
//   log, never its words.
// - `last-loaded.json`: each skill's name and when a session last loaded it, for a year. It outlives the logs, because
//   Claude Code deletes its own after 30 days. Nothing about the session.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { SessionCache, type LoadVia, type OfferedSkill, type SessionAgent, type SkillLoad, type StartedBy } from '../core/sessions.ts';
import { isBoolean, isNumber, isRecord, isString, isStringOrNull, readJsonOrNull } from '../lib/guards.ts';
import { skillerDir, writePrivateJson } from './store.ts';

const isAgent = (v: unknown): v is SessionAgent => v === 'claude-code' || v === 'codex';
const isStartedBy = (v: unknown): v is StartedBy => v === 'you' || v === 'agent';
const isVia = (v: unknown): v is LoadVia => v === 'command' || v === 'tool' || v === 'file';
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);
const isLoad = (v: unknown): v is SkillLoad => isRecord(v) && isString(v.skill) && isVia(v.via) && isStringOrNull(v.at) && (v.from === undefined || v.from === 'project' || v.from === 'plugin') && (v.plugin === undefined || isString(v.plugin));
const isSpot = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => isNumber(n) && n >= 0);

// --- Cache

const cachePath = (home: string): string => join(skillerDir(home), 'session-cache.json');

type CacheRow = {
  mtimeMs: number; size: number; id: string; agent: SessionAgent; cwd: string | null; startedAt: string | null; endedAt: string | null; startedBy: StartedBy;
  loads: SkillLoad[]; parent: string | null; reached: string[]; sdk: boolean; opening: string | null; spots: [number, number][];
  /** The listing's place in `listings`. */
  offered: number | null;
};

const isCacheRow = (v: unknown): v is CacheRow =>
  isRecord(v) && isNumber(v.mtimeMs) && isNumber(v.size) && isString(v.id) && isAgent(v.agent) && isStringOrNull(v.cwd) && isStringOrNull(v.startedAt)
  && isStringOrNull(v.endedAt) && isStartedBy(v.startedBy) && Array.isArray(v.loads) && v.loads.every(isLoad) && isStringOrNull(v.parent) && isStrings(v.reached)
  && isBoolean(v.sdk) && isStringOrNull(v.opening) && Array.isArray(v.spots) && v.spots.every(isSpot) && (v.offered === null || isNumber(v.offered));

/** A new number when a parser change makes an old reading wrong. */
const CACHE_VERSION = 3;
const isCacheFile = (v: unknown): v is { skills: unknown[]; listings: unknown[]; files: Record<string, unknown> } =>
  isRecord(v) && v.version === CACHE_VERSION && Array.isArray(v.skills) && Array.isArray(v.listings) && isRecord(v.files);

export function readSessionCache(home: string): SessionCache {
  const cache = new SessionCache();
  const file = readJsonOrNull(cachePath(home), isCacheFile);
  if (!file) return cache;
  const skills = file.skills.map((s): OfferedSkill | null => (isStrings(s) && s[0] !== undefined ? { name: s[0], description: s[1] ?? '' } : null));
  const listings = file.listings.map((l): OfferedSkill[] | null => {
    const of = Array.isArray(l) ? l.map((i) => (isNumber(i) ? skills[i] ?? null : null)) : [null];
    return of.every((s) => s !== null) ? of : null;
  });
  for (const [path, row] of Object.entries(file.files)) {
    if (!isCacheRow(row)) continue;
    const offered = row.offered === null ? null : listings[row.offered];
    if (offered === undefined || (offered === null && row.offered !== null)) continue;
    const { mtimeMs, size, id, agent, cwd, startedAt, endedAt, startedBy, loads, parent, reached, sdk, opening, spots } = row;
    cache.keep(path, { mtimeMs, size, hasPrompts: spots.length === 0, log: { facts: { id, agent, path, cwd, startedAt, endedAt, startedBy, prompts: [], offered, loads }, parent, reached, sdk, opening, spots } });
  }
  return cache;
}

/** Best effort: a read-only home still shows receipts. */
export function writeSessionCache(home: string, cache: SessionCache): void {
  const skills = new Map<OfferedSkill, number>();
  const listings = new Map<OfferedSkill[], number>();
  const shown: number[][] = [];
  const place = (offered: OfferedSkill[]): number => {
    const known = listings.get(offered);
    if (known !== undefined) return known;
    shown.push(offered.map((s) => { const at = skills.get(s) ?? skills.size; skills.set(s, at); return at; }));
    listings.set(offered, shown.length - 1);
    return shown.length - 1;
  };
  const files: Record<string, CacheRow> = {};
  for (const [path, { mtimeMs, size, log }] of cache.logs) {
    const { id, agent, cwd, startedAt, endedAt, startedBy, loads, offered } = log.facts;
    files[path] = { mtimeMs, size, id, agent, cwd, startedAt, endedAt, startedBy, loads, parent: log.parent, reached: log.reached, sdk: log.sdk, opening: log.opening, spots: log.spots, offered: offered ? place(offered) : null };
  }
  try {
    writePrivateJson(cachePath(home), { version: CACHE_VERSION, skills: [...skills.keys()].map((s) => [s.name, s.description]), listings: shown, files });
    // The cache this one replaced.
    rmSync(join(skillerDir(home), 'usage-cache.json'), { force: true });
  } catch { /* read-only home */ }
}

// --- Last loads

const DAY_MS = 86_400_000;
/** Older than this, a date says no more than "long ago". */
const KEPT_DAYS = 365;

const lastLoadsPath = (home: string): string => join(skillerDir(home), 'last-loaded.json');
const isLastLoads = (v: unknown): v is { skills: Record<string, unknown> } => isRecord(v) && v.version === 1 && isRecord(v.skills);

/**
 * Adds when each skill last loaded, as the logs say now, to what Skiller remembers, and returns all of it: a year at
 * most. Writes only what changed. Best effort: a home that can't be written still gets the answer.
 */
export function rememberLoads(home: string, loads: Record<string, string>, now: Date): Record<string, string> {
  const past = readJsonOrNull(lastLoadsPath(home), isLastLoads)?.skills ?? {};
  const since = new Date(now.getTime() - KEPT_DAYS * DAY_MS).toISOString();
  const all: Record<string, string> = {};
  // A log written while the clock was wrong can hold a date to come. Kept, it would hide every real load until then.
  const latest = now.toISOString();
  for (const [skill, at] of [...Object.entries(past), ...Object.entries(loads)]) if (isString(at) && at >= since && at <= latest && at > (all[skill] ?? '')) all[skill] = at;
  const names = Object.keys(all);
  if (names.length !== Object.keys(past).length || names.some((n) => all[n] !== past[n])) {
    try { writePrivateJson(lastLoadsPath(home), { version: 1, skills: all }); } catch { /* read-only home */ }
  }
  return all;
}
