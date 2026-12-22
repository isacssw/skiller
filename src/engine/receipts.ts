// Session receipts: what each session was shown, loaded, and asked for but never got, from the facts src/core/sessions.ts
// reads. Also the history under `<home>/.skiller/`, which outlives the logs the agents delete (session-store.ts).
import { existsSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { ScanResult } from '../core/types.ts';
import { bareSkill, mapConcurrent, projectSkillFolders, readPrompts, readSessions, type OfferedSkill, type SessionCache, type SessionFacts, type SessionLog, type SkillLoad } from '../core/sessions.ts';
import { askMatchers, findAsks } from './asks.ts';
import { isYours, loadingOf } from './records.ts';
import { readSessionCache, recordSessions, writeSessionCache, type SessionHistory } from './session-store.ts';
import type { ReceiptDetail, ReceiptRow, ReceiptsView, SkillLoading, UnmetAsk, UsageView } from './types.ts';

export type ReceiptsContext = { home: string; scan: () => ScanResult; now?: () => Date };

/** What the reviews and the API need from the receipts. `detail` fills everything but the followed checks. */
export type Receipts = {
  receipts(options?: { days?: number }): Promise<ReceiptsView>;
  detail(id: string): Promise<Omit<ReceiptDetail, 'followed' | 'followBlocked'>>;
  usage(options?: { days?: number }): Promise<UsageView>;
  /** The facts of the sessions in the window, newest first, for the review. */
  facts(options?: { days?: number }): Promise<SessionFacts[]>;
};

const DAY_MS = 86_400_000;
/** Usage and the history look this far back, so every read covers it. */
const MONTH = 30;
const TITLE_CHARS = 90;
const LABELS = { 'claude-code': 'Claude Code', codex: 'Codex' } as const;

type Known = { yours: boolean; loading: SkillLoading; builtIn: string | undefined; /** When its folder was made, as far as the disk says. */ madeAt: number | null };
/** Everything one read found, with what the scan knows of the skills. */
type Snapshot = { logs: SessionLog[]; known: Map<string, Known>; yours: ReadonlySet<string> };

const oneLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1).trimEnd()}…` : line;
};
const lastSeen = (f: SessionFacts): string => f.endedAt ?? f.startedAt ?? '';
const newestFirst = (a: SessionFacts, b: SessionFacts): number => (b.startedAt ?? '').localeCompare(a.startedAt ?? '');

/** When the skill's folder was made: 0 or nothing on a disk that doesn't keep it. */
function madeAt(paths: string[]): number | null {
  const times = paths.flatMap((p) => { try { return [statSync(p).birthtimeMs]; } catch { return []; } }).filter((t) => t > 0);
  return times.length > 0 ? Math.min(...times) : null;
}

export function createReceipts({ home, scan, now = () => new Date() }: ReceiptsContext): Receipts {
  let cache: SessionCache | undefined;
  let reading: { sinceMs: number; done: Promise<SessionLog[]> } | undefined;
  let recorded = false;

  const daysOf = (days: number | undefined, otherwise: number): number => (days !== undefined && Number.isFinite(days) && days > 0 ? days : otherwise);

  /** One read at a time: the app asks for usage and receipts together, and a cold read takes seconds. */
  const logsSince = async (days: number): Promise<SessionLog[]> => {
    const sinceMs = now().getTime() - Math.max(days, MONTH) * DAY_MS;
    if (reading && reading.sinceMs <= sinceMs + 60_000) return reading.done;
    if (reading) await reading.done.catch(() => {});
    const held = cache ??= readSessionCache(home);
    const run = async (): Promise<SessionLog[]> => {
      const { logs, changed } = await readSessions(home, { sinceMs, cache: held });
      // The cache on disk keeps no prompt, so yours are read back from the log.
      await mapConcurrent(logs.filter((l) => l.facts.startedBy === 'you'), 8, async (l) => {
        const entry = held.logs.get(l.facts.path);
        if (!entry || entry.hasPrompts) return;
        try { entry.log.facts.prompts = await readPrompts(l.facts.path, l.facts.agent, home, l.spots); entry.hasPrompts = true; } catch { /* the log went away: a receipt without prompts */ }
      });
      if (changed) writeSessionCache(home, held);
      if (changed || !recorded) { recordSessions(home, history(snapshot(logs))); recorded = true; }
      return logs;
    };
    const mine = { sinceMs, done: run() };
    reading = mine;
    try { return await mine.done; } finally { if (reading === mine) reading = undefined; }
  };

  const snapshot = (logs: SessionLog[]): Snapshot => {
    const known = new Map<string, Known>();
    for (const s of scan().skills) {
      if (known.get(s.name)?.yours) continue;
      known.set(s.name, { yours: isYours(s), loading: loadingOf(s), builtIn: s.builtIn, madeAt: madeAt(s.copies.map((c) => c.realPath)) });
    }
    return { logs, known, yours: new Set([...known].filter(([, k]) => k.yours).map(([n]) => n)) };
  };

  const folders = new Map<string, string[]>();
  /** Whether a project above `cwd` keeps a skill of that name. */
  const inProject = (cwd: string | null, skill: string): boolean => {
    if (cwd === null) return false;
    const places = folders.get(cwd) ?? projectSkillFolders(cwd, home);
    folders.set(cwd, places);
    return places.some((p) => existsSync(join(p, skill, 'SKILL.md')));
  };

  /** The loads that are skills: a typed `/compact` is a command. Plugins and agents ship skills too, so what counts is that something knows the name. */
  const loadsOf = (log: SessionLog, { known }: Snapshot): (SkillLoad & { yours: boolean })[] => {
    const shown = new Set(log.facts.offered?.map((s) => bareSkill(s.name)));
    return log.facts.loads.flatMap((l) => {
      const project = l.from === 'project' || (!known.has(l.skill) && inProject(log.facts.cwd, l.skill));
      if (!project && !known.has(l.skill) && !shown.has(l.skill)) return [];
      return [{ ...l, yours: project || (l.from !== 'plugin' && known.get(l.skill)?.yours === true) }];
    });
  };

  /** Skills asked for by name in a session of yours that never came to it, nor to a subagent it started. */
  const unmetIn = (snap: Snapshot): ((log: SessionLog) => UnmetAsk[]) => {
    const matchers = { 'claude-code': askMatchers(askable(snap, 'claude-code')), codex: askMatchers(askable(snap, 'codex')) };
    const helped = new Map<string, Set<string>>();
    /** The first time any log shows or loads a skill. */
    const firstSeen = new Map<string, string>();
    const saw = (skill: string, at: string | null): void => { if (at && at < (firstSeen.get(skill) ?? '~')) firstSeen.set(skill, at); };
    for (const { facts, parent, reached } of snap.logs) {
      if (parent) helped.set(parent, new Set([...helped.get(parent) ?? [], ...facts.loads.map((l) => l.skill), ...reached]));
      for (const l of facts.loads) saw(l.skill, l.at);
      for (const s of facts.offered ?? []) saw(bareSkill(s.name), facts.startedAt);
    }
    return ({ facts, reached }) => {
      if (facts.startedBy !== 'you') return [];
      const got = new Set([...facts.loads.map((l) => l.skill), ...reached, ...helped.get(facts.id) ?? []]);
      const shown = facts.offered && new Set(facts.offered.map((s) => bareSkill(s.name)));
      const out = new Map<string, UnmetAsk>();
      for (const p of facts.prompts) {
        for (const { skill, quote } of findAsks(p.text, matchers[facts.agent])) {
          const k = snap.known.get(skill);
          if (got.has(skill) || out.has(skill) || !k) continue;
          // Made after you asked: its folder is newer, and logs only know it from later on. One sign alone proves
          // little, because a reinstall also makes a new folder.
          const seen = firstSeen.get(skill);
          if (p.at && !shown?.has(skill) && k.madeAt !== null && k.madeAt > Date.parse(p.at) && seen !== undefined && seen > p.at) continue;
          // A skill only you can start is never in a listing, so the agent could not know it exists.
          out.set(skill, { skill, quote, at: p.at, why: k.loading === 'asked' ? 'hidden' : shown === null ? 'unknown' : shown.has(skill) ? 'ignored' : 'hidden' });
        }
      }
      return [...out.values()];
    };
  };

  /** Skills this agent could have loaded: yours, and the ones it ships. */
  const askable = ({ known }: Snapshot, agent: SessionFacts['agent']): string[] => [...known].filter(([, k]) => k.yours || k.builtIn === agent).map(([n]) => n);

  const history = (snap: Snapshot): SessionHistory => {
    const unmet = unmetIn(snap);
    return Object.fromEntries(snap.logs.flatMap((log): [string, SessionHistory[string]][] => {
      const { id, agent, startedAt, startedBy, cwd, prompts } = log.facts;
      const skills = [...new Set(loadsOf(log, snap).map((l) => l.skill))];
      if (skills.length === 0 && (startedBy === 'agent' || prompts.length === 0)) return [];
      return [[id, { agent, startedAt, startedBy, project: cwd ? basename(cwd) : null, skills, unmet: unmet(log).map((u) => u.skill) }]];
    }));
  };

  const rowOf = (log: SessionLog, snap: Snapshot, unmet: UnmetAsk[]): ReceiptRow => {
    const { id, agent, cwd, startedAt, endedAt, startedBy, prompts, offered } = log.facts;
    const loaded = new Map<string, ReceiptRow['loaded'][number]>();
    for (const { skill, via, at, yours } of loadsOf(log, snap)) if (!loaded.has(skill)) loaded.set(skill, { skill, via, at, yours });
    return {
      id, agent, agentLabel: LABELS[agent], title: oneLine(prompts[0]?.text ?? '') || (startedBy === 'agent' ? 'Started by another agent' : 'No prompt'),
      project: cwd ? basename(cwd) : null, cwd, startedAt, endedAt, startedBy, prompts: prompts.length,
      offered: offered ? offered.length : null, loaded: [...loaded.values()], unmet,
    };
  };

  /** Characters a listing takes in the agent's context: `- name: description` and the line's end. */
  const chars = (skills: OfferedSkill[]): number => skills.reduce((sum, s) => sum + s.name.length + (s.description ? s.description.length + 2 : 0) + 3, 0);
  const isYourOffer = (name: string, { yours }: Snapshot, cwd: string | null): boolean => !name.includes(':') && (yours.has(name) || inProject(cwd, name));

  const inWindow = async (days: number): Promise<{ snap: Snapshot; since: string; logs: SessionLog[] }> => {
    const since = new Date(now().getTime() - days * DAY_MS).toISOString();
    const snap = snapshot(await logsSince(days));
    return { snap, since, logs: snap.logs.filter((l) => lastSeen(l.facts) >= since).sort((a, b) => newestFirst(a.facts, b.facts)) };
  };

  return {
    receipts: async (options = {}) => {
      const days = daysOf(options.days, 7);
      const { snap, since, logs } = await inWindow(days);
      const unmet = unmetIn(snap);
      // A session opened and never used has nothing to say.
      const yours = logs.filter((l) => l.facts.startedBy === 'you' && (l.facts.prompts.length > 0 || l.facts.loads.length > 0));
      const sessions = yours.map((l) => rowOf(l, snap, unmet(l)));
      const loaded = new Set(logs.flatMap((l) => loadsOf(l, snap).filter((x) => x.yours && snap.yours.has(x.skill) && (x.at ?? since) >= since).map((x) => x.skill)));
      // A trial or a script can run with other skills than yours, so your own newest session speaks first.
      const listed = (yours.find((l) => l.facts.offered) ?? logs.find((l) => l.facts.offered))?.facts;
      const mine = listed?.offered?.filter((s) => isYourOffer(s.name, snap, listed.cwd));
      return {
        days, sessions,
        totals: {
          yours: sessions.length, agents: logs.filter((l) => l.facts.startedBy === 'agent').length,
          withSkill: sessions.filter((s) => s.loaded.length > 0).length,
          skillsLoaded: loaded.size, skills: snap.yours.size,
          unmet: sessions.reduce((sum, s) => sum + s.unmet.length, 0),
          listing: listed?.offered && mine ? { skills: listed.offered.length, chars: chars(listed.offered), yours: mine.length, yourChars: chars(mine) } : null,
        },
      };
    },
    detail: async (id) => {
      const snap = snapshot(await logsSince(MONTH));
      const log = snap.logs.find((l) => l.facts.id === id);
      if (!log) throw new Error('No session with that id. Its log may be gone.');
      const unmet = unmetIn(snap)(log);
      const { facts } = log;
      // In time order; at the same moment the prompt comes first, then what it loaded, then what it missed.
      const events = [
        ...facts.prompts.map((p) => ({ order: 0, entry: { kind: 'prompt' as const, text: p.text, at: p.at } })),
        ...loadsOf(log, snap).map((l) => ({ order: 1, entry: { kind: 'load' as const, skill: l.skill, via: l.via, at: l.at } })),
        ...unmet.map((ask) => ({ order: 2, entry: { kind: 'unmet' as const, ask } })),
      ].map((e) => ({ ...e, at: (e.entry.kind === 'unmet' ? e.entry.ask.at : e.entry.at) ?? '' }));
      return {
        ...rowOf(log, snap, unmet),
        offeredSkills: facts.offered?.map((s) => ({ name: s.name, yours: isYourOffer(s.name, snap, facts.cwd) })) ?? null,
        timeline: events.sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order).map((e) => e.entry),
      };
    },
    usage: async (options = {}) => {
      const days = daysOf(options.days, MONTH);
      const { snap, since, logs } = await inWindow(days);
      const skills: UsageView['skills'] = {};
      for (const { facts } of logs) {
        const last = new Map<string, string>();
        for (const l of facts.loads) {
          const at = l.at ?? facts.endedAt ?? '';
          // Only names that are skills here, and only loads inside the window, though the log may start before it.
          if (at >= since && snap.known.has(l.skill) && at > (last.get(l.skill) ?? '')) last.set(l.skill, at);
        }
        for (const [skill, at] of last) {
          const row = skills[skill] ??= { uses: 0, byYou: 0, last: '' };
          row.uses += 1;
          if (facts.startedBy === 'you') row.byYou += 1;
          if (at > row.last) row.last = at;
        }
      }
      const sources = (['claude-code', 'codex'] as const).map((source) => ({ source, label: LABELS[source], sessions: logs.filter((l) => l.facts.agent === source).length }));
      return { days, sources: sources.filter((s) => s.sessions > 0), skills };
    },
    facts: async (options = {}) => (await inWindow(daysOf(options.days, 7))).logs.map((l) => l.facts),
  };
}
