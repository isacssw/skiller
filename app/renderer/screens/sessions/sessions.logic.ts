// Sessions' pure half: the answer at the top, sessions by day, what needs a look and the one thing that fixes it, a
// session's timeline, and what an agent said a session followed. No React.
import type { AgentSettingsView, CheckView, FollowedStep, FollowedView, MissFinding, ReceiptDetail, ReceiptRow, ReceiptsView, RepeatFinding, SessionReviewView, UnmetAsk } from '../../../../src/engine/types.ts';
import type { SkillSelect } from '../../shell/nav.logic.ts';

export type Days = 7 | 30;

/** The answer over the list, in two parts: the number, then the rest of the sentence. Null with no session to count. */
export function answer(t: Pick<ReceiptsView['totals'], 'yours' | 'withSkill'>): { strong: string; rest: string } | null {
  if (t.yours === 0) return null;
  const sessions = t.yours === 1 ? 'session' : 'sessions';
  return t.withSkill === 0 ? { strong: 'None', rest: `of ${t.yours} ${sessions} used a skill` } : { strong: `${t.withSkill}`, rest: `of ${t.yours} ${sessions} used a skill` };
}

/** Sessions other agents started, in one line; null for none. */
export const agentsLine = (agents: number): string | null => (agents ? (agents === 1 ? 'Another one was started by an agent.' : `Another ${agents} were started by your agents.`) : null);

const dateOf = (at: string | null): Date | null => {
  const d = at === null ? null : new Date(at);
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const dayKey = (d: Date): string => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const weekday = new Intl.DateTimeFormat([], { weekday: 'long', day: 'numeric', month: 'short' });
const clock = new Intl.DateTimeFormat([], { timeStyle: 'short' });

/** The time of day: "14:05"; "" when the log doesn't say. */
export const timeOf = (at: string | null): string => { const d = dateOf(at); return d ? clock.format(d) : ''; };

/** Today, Yesterday, or "Friday 18 Dec". */
export function dayLabel(at: string | null, now: Date): string {
  const d = dateOf(at);
  if (!d) return 'No date';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return dayKey(d) === dayKey(now) ? 'Today' : dayKey(d) === dayKey(yesterday) ? 'Yesterday' : weekday.format(d);
}

/** Sessions by the day they started, in the order given (newest first). */
export function byDay(rows: readonly ReceiptRow[], now: Date): { label: string; rows: ReceiptRow[] }[] {
  const days: { label: string; rows: ReceiptRow[] }[] = [];
  for (const row of rows) {
    const label = dayLabel(row.startedAt ?? row.endedAt, now);
    const last = days.at(-1);
    if (last?.label === label) last.rows.push(row);
    else days.push({ label, rows: [row] });
  }
  return days;
}

/** "web · Claude Code". */
export const rowMeta = (r: Pick<ReceiptRow, 'project' | 'agentLabel'>): string => [r.project, r.agentLabel].filter(Boolean).join(' · ');

/** The skills a row shows as chips, yours first, and how many more there are. */
export function chips(loaded: ReceiptRow['loaded'], max = 3): { shown: ReceiptRow['loaded']; more: number } {
  const sorted = [...loaded].sort((a, b) => Number(b.yours) - Number(a.yours));
  return { shown: sorted.slice(0, max), more: Math.max(0, sorted.length - max) };
}

type Via = ReceiptRow['loaded'][number]['via'];
/** How a skill got in. */
export const viaWords = (via: Via): string => (via === 'command' ? 'you typed it' : via === 'tool' ? 'the agent picked it' : 'it opened the file');

/** Whose skill it was, when not the one of that name in your home. */
export const whose = (l: Pick<ReceiptRow['loaded'][number], 'from'>): string | null => (l.from === 'project' ? 'from this project’s folder' : l.from === 'plugin' ? 'from a plugin' : null);

/** How it got in, and whose it was: "The agent picked it · from this project's folder". */
export const loadLine = (l: Pick<ReceiptRow['loaded'][number], 'via' | 'from'>): string =>
  [viaWords(l.via).replace(/^./, (c) => c.toUpperCase()), whose(l)].filter(Boolean).join(' · ');

/** Whether the skill a session loaded is the one of that name in Skills: only then may its name and "Make the skill clearer" lead there. */
export const isHomeSkill = (l: Pick<ReceiptRow['loaded'][number], 'skill' | 'from'>, skills: ReadonlySet<string>): boolean => !l.from && skills.has(l.skill);

/** What a row says of its checks: one going, or how many steps the session skipped. Null when nothing needs you. */
export function rowCheck(r: Pick<ReceiptRow, 'checked'>): { going: true } | { going: false; text: string; title: string } | null {
  const checked = r.checked ?? [];
  if (checked.some((c) => c.going)) return { going: true };
  const missed = checked.filter((c) => c.skipped);
  if (missed.length === 0) return null;
  return { going: false, text: `${missed.reduce((n, c) => n + (c.skipped ?? 0), 0)} skipped`, title: `Steps skipped: ${missed.map((c) => `${c.skipped ?? 0} of ${c.skill}`).join(', ')}` };
}

/** The newest session that loaded a skill of yours, to lead a person to their first "Did it follow the skill?"; null once any here was checked. */
export const firstToCheck = (rows: readonly Pick<ReceiptRow, 'id' | 'loaded' | 'checked'>[]): string | null =>
  rows.some((r) => r.checked?.length) ? null : rows.find((r) => r.loaded.some((l) => l.yours))?.id ?? null;

/** Reads that overlap: each asks for a ticket, and only the newest ticket may show what it read. */
export function newestOnly(): () => () => boolean {
  let last = 0;
  return () => { const mine = ++last; return () => mine === last; };
}

// --- Needs a look

export type Look = {
  key: string; skill: string;
  /** What happened, then why, each a short sentence. `why` is null when nobody knows. */
  what: string; why: string | null;
  /** The newest session it happened in, and what you typed there. */
  session: string; quote: string;
  fix: AskFix;
};

/** The place that fixes an ask. `letLoad`: a change Skiller can offer at once (`withoutSwitch`); `select` is where to go when it can't. */
export type AskFix = { label: string; select: SkillSelect; letLoad?: true };

/** How you name a skill so the agent loads it: `/name` in Claude Code, `$name` in Codex. */
const typed = (agent: ReceiptRow['agent'], skill: string): string => `${agent === 'codex' ? '$' : '/'}${skill}`;

/** The line that keeps an agent from loading a skill by itself. */
const SWITCH = /^disable-model-invocation[ \t]*:/;

/** A SKILL.md without that line in its frontmatter; null when it has none there, so there is nothing to take out. */
export function withoutSwitch(text: string): string | null {
  const lines = text.split('\n');
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  const at = lines.findIndex((l, i) => i > 0 && i < end && SWITCH.test(l));
  return at < 0 ? null : lines.toSpliced(at, 1).join('\n');
}

/** Why the ask went nowhere, as the skill is installed now, and the place that fixes it. */
export function askFix(ask: Pick<UnmetAsk, 'skill' | 'fix'>, row: Pick<ReceiptRow, 'agent' | 'agentLabel'>): { why: string | null; fix: AskFix } {
  const name = ask.skill;
  const call = typed(row.agent, name);
  switch (ask.fix) {
    case 'install': return { why: `It isn't installed for ${row.agentLabel}.`, fix: { label: `Add to ${row.agentLabel}`, select: { name, tab: 'installs' } } };
    case 'asked-only':
      // Codex keeps its switch in another file, which the editor here doesn't open.
      return row.agent === 'codex' ? { why: `It loads only when you type ${call}, as its agents/openai.yaml says.`, fix: { label: 'Open skill', select: { name, tab: 'content' } } }
        : { why: `It loads only when you type ${call}.`, fix: { label: 'Let the agent load it by itself', select: { name, tab: 'content', edit: true, at: 'disable-model-invocation' }, letLoad: true } };
    // It had it and may load it: whether it does is what the skill's test answers.
    case 'say-command': return { why: `Type ${call} to make it load.`, fix: { label: 'Test it', select: { name, tab: 'check' } } };
    case 'none': return { why: null, fix: { label: 'Test it', select: { name, tab: 'check' } } };
  }
}

const askWhat = (ask: Pick<UnmetAsk, 'skill' | 'why'>, agent: string, sessions: number): string => {
  const asked = `You asked for ${ask.skill}${sessions > 1 ? ` in ${sessions} sessions` : ''}.`;
  return ask.why === 'hidden' ? `${asked} ${agent} couldn't see it.` : ask.why === 'ignored' ? `${asked} ${agent} saw it and didn't load it.` : `${asked} It never loaded.`;
};

/** It couldn't see the skill then, and nothing keeps it from seeing it now: you installed it or let it load since. */
const isOver = (ask: Pick<UnmetAsk, 'why' | 'fix'>): boolean => ask.why === 'hidden' && ask.fix === 'none';

/**
 * Skills you asked for and never got, once per skill and agent, newest first. Not one the same agent has loaded in a
 * later session, one that is over, or one for a skill you no longer have: there is nothing to fix.
 */
export function unmetLooks(rows: readonly ReceiptRow[], skills: ReadonlySet<string>): Look[] {
  const time = (at: string | null): number => dateOf(at)?.getTime() ?? 0;
  const loadedAt = new Map<string, number>();
  for (const r of rows) for (const l of r.loaded) {
    const key = `${r.agent}:${l.skill}`;
    loadedAt.set(key, Math.max(loadedAt.get(key) ?? 0, time(l.at ?? r.startedAt)));
  }
  const groups = new Map<string, { row: ReceiptRow; ask: UnmetAsk; at: number; sessions: Set<string> }>();
  for (const row of rows) for (const ask of row.unmet) {
    if (!skills.has(ask.skill) || isOver(ask)) continue;
    const key = `${row.agent}:${ask.skill}`;
    const at = time(ask.at ?? row.startedAt);
    if ((loadedAt.get(key) ?? 0) > at) continue;
    const g = groups.get(key);
    if (!g) { groups.set(key, { row, ask, at, sessions: new Set([row.id]) }); continue; }
    g.sessions.add(row.id);
    if (at > g.at) Object.assign(g, { row, ask, at });
  }
  return [...groups].sort(([, a], [, b]) => b.at - a.at).map(([key, { row, ask, sessions }]) =>
    ({ key: `ask:${key}`, skill: ask.skill, what: askWhat(ask, row.agentLabel, sessions.size), session: row.id, quote: ask.quote, ...askFix(ask, row) }));
}

// --- The review

/** The findings still open: not marked wrong, not in a test yet, and no skill made for them since. */
export const openMisses = (v: Pick<SessionReviewView, 'misses'>): MissFinding[] => v.misses.filter((m) => m.right !== false && !m.inTest);
export const openRepeats = (v: Pick<SessionReviewView, 'repeats'>, skills: ReadonlySet<string>): RepeatFinding[] =>
  v.repeats.filter((r) => r.right !== false && !skills.has(r.suggested.name));

/** A request you repeat, as a new skill to start from: its line, and what you typed each time under one heading, for you to turn into steps. */
export const skillFrom = (r: Pick<RepeatFinding, 'suggested' | 'sessions'>): { name: string; description: string; body: string } =>
  ({ ...r.suggested, body: `## What you asked for\n\n${[...new Set(r.sessions.map((s) => s.quote.replace(/\s+/g, ' ').trim()))].map((q) => `- “${q}”`).join('\n')}` });

/** A miss was the first prompt of its skill's test, which needs more beside it: the agent drafts them, or you write them. Null when there are others. */
export const restOfTest = (v: Pick<CheckView, 'prompts' | 'draftBlocked' | 'drafting'>): 'draft' | 'write' | null =>
  v.prompts.length > 1 ? null : v.draftBlocked || v.drafting?.status === 'drafting' ? 'write' : 'draft';

/** Whether the last review has anything to show under what needs a look. */
export const reviewSays = (v: Pick<SessionReviewView, 'status'>): boolean => v.status !== 'none';

/** Where the last review stands, in one quiet line; null when there is nothing to say. */
export function reviewLine(v: SessionReviewView, day: (at: string) => string): string | null {
  if (v.status === 'cancelled') return v.error ?? 'Review cancelled.';
  if (v.status !== 'done') return null;
  const read = `${v.judge ?? 'Your agent'} read ${v.read.prompts} prompt${v.read.prompts === 1 ? '' : 's'}${v.endedAt ? ` on ${day(v.endedAt)}` : ''}`;
  // Findings you have dealt with are not "no missed skills": then it says only what was read.
  return v.misses.length + v.repeats.length + v.verdicts.wrong === 0 ? `${read}: no missed skills.` : `${read}.`;
}

/** The agent a review goes to, as Settings › Agent has it; null when none is picked. */
export const readerName = (v: Pick<AgentSettingsView, 'backend' | 'agent' | 'agents'> | undefined): string | null =>
  !v ? null : v.backend === 't3' ? 'T3 Code' : v.agents.find((a) => a.id === v.agent)?.name ?? null;

// --- One session

/** How long it went: "12 min", "1 h 5 min"; null under a minute or unknown. */
export function lasted(from: string | null, to: string | null): string | null {
  const a = dateOf(from); const b = dateOf(to);
  const min = a && b ? Math.round((b.getTime() - a.getTime()) / 60_000) : 0;
  if (min < 1) return null;
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

export type TimelineItem = ReceiptDetail['timeline'][number];
type ShownItem = Exclude<TimelineItem, { kind: 'unmet' }>;
/** `unmet`: the skills this prompt asked for and never got. The card over the timeline says why, so the prompt is only marked. */
export type TimelineRow = { kind: 'item'; item: ShownItem; index: number; unmet?: string[] } | { kind: 'more'; items: { item: ShownItem; index: number }[] };

/**
 * The timeline with its long runs of prompts folded: the first prompt, every load, the prompt right before each, and
 * one that asked for a skill it never got all stay; three or more others in a row become one "N more prompts" row.
 */
export function foldTimeline(items: readonly TimelineItem[]): TimelineRow[] {
  const asked = new Map<number, string[]>();
  let prompt = -1;
  items.forEach((item, index) => {
    if (item.kind === 'prompt') prompt = index;
    else if (item.kind === 'unmet' && prompt >= 0) asked.set(prompt, [...asked.get(prompt) ?? [], item.ask.skill]);
  });
  const rows: TimelineRow[] = [];
  let run: { item: ShownItem; index: number }[] = [];
  const flush = () => {
    if (run.length > 2) rows.push({ kind: 'more', items: run });
    else rows.push(...run.map((r) => ({ kind: 'item' as const, ...r })));
    run = [];
  };
  items.forEach((item, index) => {
    if (item.kind === 'unmet') return;
    const unmet = asked.get(index);
    if (item.kind === 'prompt' && index > 0 && !unmet && items[index + 1]?.kind !== 'load') { run.push({ item, index }); return; }
    flush();
    rows.push({ kind: 'item', item, index, ...(unmet ? { unmet } : {}) });
  });
  flush();
  return rows;
}

/** The latest answer about one skill in a session. */
export const followedOf = (d: Pick<ReceiptDetail, 'followed'>, skill: string): FollowedView | undefined =>
  d.followed.filter((f) => f.skill === skill).toSorted((a, b) => b.at.localeCompare(a.at))[0];

/** Whether a check has given an answer: steps, or that nothing in the skill came up. */
export const isAnswered = (f: FollowedView | undefined): boolean => f !== undefined && (f.steps.length > 0 || f.status === 'done');

/** One loaded skill's card. `answered`: there is an answer to show, also under a later check that runs or failed. */
export type FollowCard = {
  answered: boolean; running: boolean;
  /** The one button: nothing while it runs, or once an answer has nothing to fix. */
  action: 'check' | 'fix' | null;
  /** The quiet way to ask once more, under an answer. */
  again: boolean;
  /** What went wrong with the latest check, or what a cancel left going. */
  trouble: { text: string; failed: boolean } | null;
  /** What to know of the answer's text of the skill. */
  note: string | null;
};
export function followCard(f: FollowedView | undefined, { home, blocked }: { /** It is the skill in your home, so it can be fixed there. */ home: boolean; blocked: boolean }): FollowCard {
  const answered = isAnswered(f);
  const running = f?.status === 'running';
  const skipped = f?.steps.some((s) => s.result === 'skipped') ?? false;
  return {
    answered, running,
    // Once the skill changed, a new session tells whether that helped: this one can't have followed the new text.
    action: running ? null : !answered ? (blocked ? null : 'check') : skipped && home && !f?.skillChanged ? 'fix' : null,
    again: answered && !running && !blocked,
    trouble: f?.status === 'failed' ? { text: f.error ?? 'The check stopped.', failed: true } : f?.status === 'cancelled' && (!answered || f.error) ? { text: f.error ?? 'Cancelled.', failed: false } : null,
    note: !answered || !f ? null : f.skillChanged ? 'The skill has changed since. A new session shows if that helped.' : f.judgedOn === 'today' ? 'Read against today’s skill: the log has no copy of the one it loaded.' : `Read by ${f.judge}.`,
  };
}

/** What needs you, skipped then unclear, and apart from it what was done, which folds away. */
export const splitSteps = (steps: readonly FollowedStep[]): { look: FollowedStep[]; done: FollowedStep[] } => {
  const of = (result: FollowedStep['result']) => steps.filter((s) => s.result === result);
  return { look: [...of('skipped'), ...of('unclear')], done: of('done') };
};

/** "5 done · 1 skipped · 1 unclear", leaving out what there is none of. */
export const followedCounts = (steps: readonly FollowedStep[]): { result: FollowedStep['result']; text: string }[] =>
  (['done', 'skipped', 'unclear'] as const).map((result) => ({ result, n: steps.filter((s) => s.result === result).length })).filter((c) => c.n > 0).map((c) => ({ result: c.result, text: `${c.n} ${c.result}` }));

/** What to ask the agent to improve, from what a session skipped. */
export const fixGoal = (steps: readonly FollowedStep[]): string =>
  `A session skipped ${steps.filter((s) => s.result === 'skipped').map((s) => `“${s.instruction.replace(/[.;:,\s]+$/, '')}”`).join(' and ')}. Make that harder to miss.`;
