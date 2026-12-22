// What Skiller keeps about sessions under `<home>/.skiller/`, both private to this computer:
// - `session-cache.json`: what each log said, so an unchanged one is not read again. It keeps where a prompt is in the
//   log, never its words.
// - `history-sessions.json`: the skills each session loaded or missed, which outlives the logs (Claude Code deletes its
//   own after 30 days). No prompt, no title, and of the folder only its name.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { SessionCache, type LoadVia, type OfferedSkill, type SessionAgent, type SkillLoad, type StartedBy } from '../core/sessions.ts';
import { isBoolean, isNumber, isRecord, isString, isStringOrNull, readJsonOrNull } from '../lib/guards.ts';
import { skillerDir, writeTextAtomic } from './store.ts';

const isAgent = (v: unknown): v is SessionAgent => v === 'claude-code' || v === 'codex';
const isStartedBy = (v: unknown): v is StartedBy => v === 'you' || v === 'agent';
const isVia = (v: unknown): v is LoadVia => v === 'command' || v === 'tool' || v === 'file';
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);
const isLoad = (v: unknown): v is SkillLoad => isRecord(v) && isString(v.skill) && isVia(v.via) && isStringOrNull(v.at) && (v.from === undefined || v.from === 'project' || v.from === 'plugin');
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
const CACHE_VERSION = 1;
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
    files[path] = { mtimeMs, size, id, agent, cwd, startedAt, endedAt, startedBy, loads, parent: log.parent, reached: startedBy === 'you' ? log.reached : [], sdk: log.sdk, opening: log.opening, spots: log.spots, offered: offered ? place(offered) : null };
  }
  try {
    writeTextAtomic(cachePath(home), JSON.stringify({ version: CACHE_VERSION, skills: [...skills.keys()].map((s) => [s.name, s.description]), listings: shown, files }));
    // The cache this one replaced.
    rmSync(join(skillerDir(home), 'usage-cache.json'), { force: true });
  } catch { /* read-only home */ }
}

// --- History

/** One session Skiller saw: yours, or another agent's that loaded a skill. */
type PastSession = {
  agent: SessionAgent; startedAt: string | null; startedBy: StartedBy; project: string | null;
  skills: string[];
  /** Asked for by name, never loaded. */
  unmet: string[];
};
export type SessionHistory = Record<string, PastSession>;

const historyPath = (home: string): string => join(skillerDir(home), 'history-sessions.json');
const isPast = (v: unknown): v is PastSession =>
  isRecord(v) && isAgent(v.agent) && isStringOrNull(v.startedAt) && isStartedBy(v.startedBy) && isStringOrNull(v.project) && isStrings(v.skills) && isStrings(v.unmet);
const isHistoryFile = (v: unknown): v is { sessions: Record<string, unknown> } => isRecord(v) && v.version === 1 && isRecord(v.sessions);

/** The skills of every session Skiller has seen, gone logs included. A broken file or entry reads as nothing. */
function readSessionHistory(home: string): SessionHistory {
  const file = readJsonOrNull(historyPath(home), isHistoryFile);
  return Object.fromEntries(Object.entries(file?.sessions ?? {}).flatMap(([id, s]): [string, PastSession][] =>
    (isPast(s) ? [[id, { agent: s.agent, startedAt: s.startedAt, startedBy: s.startedBy, project: s.project, skills: s.skills, unmet: s.unmet }]] : [])));
}

const same = (a: PastSession | undefined, b: PastSession): boolean => a !== undefined && JSON.stringify(a) === JSON.stringify(b);

/** Adds what the logs say now to the history, and writes it only when that changes something. Best effort. */
export function recordSessions(home: string, now: SessionHistory): void {
  const past = readSessionHistory(home);
  const news = Object.entries(now).filter(([id, s]) => !same(past[id], s));
  if (news.length === 0) return;
  try { writeTextAtomic(historyPath(home), `${JSON.stringify({ version: 1, sessions: { ...past, ...Object.fromEntries(news) } })}\n`); } catch { /* read-only home */ }
}
