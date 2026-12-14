// The chat kit's pure half: an agent's transcript as rows (your messages, its replies, its tools folded per turn),
// the clock words, the follow-scroll state, the composer's keys and a trial's timeline. No React, no Electron.
import type { TranscriptEntry } from '../../../../src/engine/agent/backend.ts';
import type { TrialEvent, TrialOutcome } from '../../../../src/engine/model.ts';

/** The icon a tool row shows, by its ACP kind. */
export type ToolIcon = 'read' | 'edit' | 'execute' | 'search' | 'fetch' | 'other';
/** A trial event's icon: a tool's, or one of the run's own steps. */
export type EventIcon = ToolIcon | 'skill' | 'agent' | 'blocked' | 'network' | 'pr' | 'check' | 'judge' | 'limit' | 'error' | 'setup';

const KIND_ICON: Record<string, ToolIcon> = {
  read: 'read', edit: 'edit', delete: 'edit', move: 'edit', execute: 'execute', search: 'search', fetch: 'fetch',
};

/** An ACP tool kind as its icon: read, edit (delete and move too), execute, search, fetch; anything else is other. */
export const toolIcon = (kind: string | null | undefined): ToolIcon => (kind ? KIND_ICON[kind] : undefined) ?? 'other';

/** A tool named only by its title ("Edit test/pager.test.js", "Run npm test"): its icon from the first word. */
export function titleIcon(title: string): ToolIcon {
  const word = /^\s*\$?\s*([A-Za-z]+)/.exec(title)?.[1]?.toLowerCase() ?? '';
  if (/^(read|view|open|cat)$/.test(word)) return 'read';
  if (/^(edit|write|create|delete|remove|move|rename|patch|update)$/.test(word)) return 'edit';
  if (/^(run|execute|bash|shell|npm|pnpm|node|git|make)$/.test(word) || /^\s*\$/.test(title)) return 'execute';
  if (/^(search|grep|find|glob|list|ls)$/.test(word)) return 'search';
  if (/^(fetch|web|get|download|curl)$/.test(word)) return 'fetch';
  return 'other';
}

/** One tool call on a row: open while the agent is in it. */
export type ToolLine = { id: string; title: string; icon: ToolIcon; failed: boolean; open: boolean };

export type ChatRow =
  | { kind: 'you'; key: string; text: string }
  | { kind: 'agent'; key: string; text: string; live: boolean }
  | { kind: 'work'; key: string; tools: ToolLine[]; seconds: number | null; live: boolean };

type Live = { reply: string; tools: { id: string; title: string; kind: string | null }[] } | null;

/** How a surface says a message: null leaves it out (a brief Skiller wrote, a reply that is only a fenced block). */
export type Say = { you?: (text: string) => string | null; agent?: (text: string) => string | null };

const seconds = (from: string | undefined, to: string | undefined): number | null => {
  if (!from || !to) return null;
  const s = (Date.parse(to) - Date.parse(from)) / 1000;
  return Number.isFinite(s) && s >= 0 ? Math.round(s) : null;
};

/**
 * A transcript as chat rows, turn by turn: what you said, the tools the agent used (one work row per turn), then what
 * it replied. `live` is the turn going now: its open tools and its reply so far join the latest turn.
 */
export function chatRows(entries: Pick<TranscriptEntry, 'role' | 'runId' | 'text' | 'at' | 'kind' | 'failed'>[], live: Live, say: Say = {}): ChatRow[] {
  const you = say.you ?? ((t: string) => t.trim() || null);
  const agent = say.agent ?? ((t: string) => t.trim() || null);
  const turns: string[] = [];
  for (const e of entries) if (!turns.includes(e.runId)) turns.push(e.runId);
  const going = live ? turns.at(-1) ?? 'live' : null;
  if (going && !turns.includes(going)) turns.push(going);
  const rows: ChatRow[] = [];
  for (const turn of turns) {
    const mine = entries.filter((e) => e.runId === turn);
    const isLive = turn === going;
    mine.filter((e) => e.role === 'user').forEach((e, i) => {
      const text = you(e.text);
      if (text) rows.push({ kind: 'you', key: `${turn}-you-${i}`, text });
    });
    const tools: ToolLine[] = mine.filter((e) => e.role === 'tool').map((e, i) => ({ id: `${turn}-${i}`, title: firstLine(e.text), icon: toolIcon(e.kind), failed: e.failed === true, open: false }));
    if (isLive && live) {
      for (const t of live.tools) tools.push({ id: t.id, title: firstLine(t.title), icon: toolIcon(t.kind), failed: false, open: true });
    }
    if (tools.length > 0) {
      const from = mine.find((e) => e.role === 'user')?.at ?? mine[0]?.at;
      rows.push({ kind: 'work', key: `${turn}-work`, tools, seconds: isLive ? null : seconds(from, mine.at(-1)?.at), live: isLive });
    }
    const replies = mine.filter((e) => e.role === 'assistant');
    replies.forEach((e, i) => {
      const text = agent(e.text);
      if (text) rows.push({ kind: 'agent', key: `${turn}-agent-${i}`, text, live: false });
    });
    // Keyed as the reply it becomes, so the row stays put (no second rise) when the turn ends.
    if (isLive && live?.reply) {
      const text = agent(live.reply);
      if (text) rows.push({ kind: 'agent', key: `${turn}-agent-${replies.length}`, text, live: true });
    }
  }
  return rows;
}

const firstLine = (text: string): string => text.split('\n').map((s) => s.trim()).find(Boolean) ?? '';

/** A reply with its fenced blocks taken out (the machine part Skiller reads), an unclosed one while it streams too. */
export const withoutFences = (text: string): string => text.replace(/(`{3,})[^\n]*(?:\n[\s\S]*?(?:\1|$)|$)/g, '').trim();

/** Elapsed time in words for the working line: "12s", "1m 05s", "2h 03m". */
export function workingFor(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** Seconds since an ISO time, never below zero. */
export const secondsSince = (from: string, now: number): number => Math.max(0, Math.floor((now - Date.parse(from)) / 1000)) || 0;

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A finished turn's fold: "Worked for 12s · 4 tools", "· 1 failed" when one did; without a time, just the tools. */
export function workedLine(tools: Pick<ToolLine, 'failed'>[], secs: number | null): string {
  const failed = tools.filter((t) => t.failed).length;
  return [secs === null ? null : `Worked for ${workingFor(secs)}`, plural(tools.length, 'tool'), failed ? `${failed} failed` : null].filter(Boolean).join(' · ');
}

// --- Follow-scroll: a log follows its end until you scroll up; it follows again once you come back to the end.

export type Follow = { mode: 'following' } | { mode: 'released'; atEnd: boolean };
export const FOLLOWING: Follow = { mode: 'following' };
/** How close to the end counts as at the end, in px. */
const REARM_PX = 40;

export const nearEnd = (el: { scrollHeight: number; scrollTop: number; clientHeight: number }, px = REARM_PX): boolean => el.scrollHeight - el.scrollTop - el.clientHeight <= px;

/**
 * `navigated`: you scrolled up (wheel, keys, the scrollbar): that always wins over new content. `leftEnd` and
 * `reachedEnd` come from the scroll position; following comes back only after you left the end and returned to it.
 */
export function follow(state: Follow, event: 'navigated' | 'leftEnd' | 'reachedEnd'): Follow {
  switch (event) {
    case 'navigated': return state.mode === 'released' ? state : { mode: 'released', atEnd: true };
    case 'leftEnd': return state.mode === 'released' && state.atEnd ? { mode: 'released', atEnd: false } : state;
    case 'reachedEnd': return state.mode === 'released' && !state.atEnd ? FOLLOWING : state;
  }
}

// --- The composer.

/** What a key in the composer does: Enter sends (not mid-IME, not with Shift), Esc stops the agent when empty. */
export function composerKey(e: { key: string; shiftKey: boolean; isComposing: boolean }, s: { empty: boolean; canStop: boolean; canSend: boolean }): 'send' | 'stop' | 'hold' | null {
  if (e.isComposing) return null;
  if (e.key === 'Enter' && !e.shiftKey) return s.canSend && !s.empty ? 'send' : 'hold';
  if (e.key === 'Escape' && s.empty && s.canStop) return 'stop';
  return null;
}

// --- A trial's timeline.

export type TimelineTone = 'plain' | 'quiet' | 'bone' | 'blood';
export type TimelineRow = { at: string; icon: EventIcon; text: string; detail: string | null; tone: TimelineTone; kind: TrialEvent['kind'] };

const EVENT_ICON: Record<Exclude<TrialEvent['kind'], 'tool'>, EventIcon> = {
  setup: 'setup', skill: 'skill', agent: 'agent', refused: 'blocked', pr: 'pr', network: 'network', limit: 'limit', check: 'check', grade: 'judge', error: 'error',
};

/** A tool's icon is its verb's; a skill step that reads the file ("Read ~/.claude/skills/x/SKILL.md") is a read, so it isn't drawn like "Loaded x". */
const eventIcon = (e: Pick<TrialEvent, 'kind' | 'text'>): EventIcon =>
  e.kind === 'tool' ? titleIcon(e.text) : e.kind === 'skill' && titleIcon(e.text) === 'read' ? 'read' : EVENT_ICON[e.kind];

/**
 * Blood only for what went wrong: an error, a limit hit, a tool, check or PR step that failed. A refused connection
 * is the sandbox doing its job, and a refused permission on a passing try changed nothing: both stay quiet.
 */
export function eventTone(e: Pick<TrialEvent, 'kind' | 'ok'>, outcome: TrialOutcome): TimelineTone {
  if (e.kind === 'error' || e.kind === 'limit') return 'blood';
  if (e.kind === 'network' || e.kind === 'setup') return 'quiet';
  if (e.kind === 'refused') return outcome === 'pass' ? 'quiet' : 'blood';
  if (e.ok === false) return 'blood';
  if (e.kind === 'skill') return 'bone';
  return 'plain';
}

/** "0:12" from the try's start: a quiet gutter. */
export const clock = (at: string, start: number | null): string => {
  if (start === null) return '';
  const s = Math.max(0, Math.round((Date.parse(at) - start) / 1000)) || 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * A try's events: setup folded into one line ("Sandbox ready · 3 steps"), the rest as rows with a time gutter. On a
 * passing try a refused connection is the sandbox doing its job: it folds in with the setup, unsaid in its line. On any
 * other try it stays a row, since it may be why.
 */
export function timeline(events: TrialEvent[], startedAt: string | null, outcome: TrialOutcome): { setup: { line: string; steps: string[] } | null; rows: TimelineRow[] } {
  const start = startedAt ? Date.parse(startedAt) : null;
  const folds = (e: TrialEvent) => e.kind === 'setup' || (e.kind === 'network' && outcome === 'pass');
  const setup = events.filter((e) => e.kind === 'setup');
  const refused = events.filter((e) => e.kind === 'network' && outcome === 'pass');
  const rows = events.filter((e) => !folds(e)).map((e): TimelineRow => ({
    at: clock(e.at, Number.isFinite(start) ? start : null), icon: eventIcon(e), text: e.text, detail: e.detail ?? null, tone: eventTone(e, outcome), kind: e.kind,
  }));
  // A refused connection on a pass changed nothing: it sits in the fold, never in the line, so a pass never reads like an error.
  const line = setup.length ? `Sandbox ready · ${plural(setup.length, 'step')}` : 'Sandbox ready';
  return { setup: setup.length || refused.length ? { line, steps: [...setup, ...refused].map((e) => e.text) } : null, rows };
}
