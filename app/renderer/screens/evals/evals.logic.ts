// The Tests place's pure half: how a result reads (tasks done, vs last run), the history across skills, the task ×
// try grid, the transcript's badges. No React, so tests import it.
import type { CodeCheck, RunStatus, ScorePoint, TrialEvent, TrialOutcome } from '../../../../src/engine/model.ts';
import { timeline, type TimelineRow } from '../../ui/chat/chat.logic.ts';
import type { CheckSummary, EvalsView, RunRow, RunView, ScoreView, SkillDetail } from '../../../../src/engine/types.ts';

/** Money as the agent reported it. Unknown is said, never shown as zero. */
export const money = (usd: number | null | undefined): string => (usd === null || usd === undefined ? 'unknown' : `$${usd < 0.01 && usd > 0 ? usd.toFixed(3) : usd.toFixed(2)}`);

/** A length of time in words, the way a running clock says it ("4s", "1m 05s", "1h 02m"); unknown when nothing measured it. */
export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'unknown';
  const t = Math.max(0, Math.round(seconds));
  if (t < 60) return `${t}s`;
  if (t < 3600) return `${Math.floor(t / 60)}m ${String(t % 60).padStart(2, '0')}s`;
  return `${Math.floor(t / 3600)}h ${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}m`;
}

/** One try of a task: ✓ pass, ✗ fail, … running, ! errored, ○ waiting. Shape and word, so it reads without colour. */
export const CELL: Record<TrialOutcome | 'not-run', { glyph: string; word: string; tone: 'bone' | 'blood' | 'fog' | 'grave' }> = {
  pass: { glyph: '✓', word: 'pass', tone: 'bone' },
  fail: { glyph: '✗', word: 'fail', tone: 'blood' },
  running: { glyph: '…', word: 'running', tone: 'fog' },
  errored: { glyph: '!', word: 'errored', tone: 'blood' },
  queued: { glyph: '○', word: 'queued', tone: 'grave' },
  cancelled: { glyph: '–', word: 'cancelled', tone: 'grave' },
  'not-run': { glyph: '○', word: 'not run', tone: 'grave' },
};

export const runGoing = (status: RunStatus): boolean => status === 'running' || status === 'queued' || status === 'waiting';

/** What a run's status says. A partial run is never a pass. */
export function runStatusWord(status: RunStatus, partial: boolean): string {
  if (status === 'interrupted') return partial ? 'Interrupted · partial' : 'Interrupted';
  if (status === 'complete') return 'Complete';
  if (status === 'errored') return 'Errored';
  if (status === 'running' || status === 'waiting') return 'Running';
  return 'Queued';
}

/** A team run's tries: "7/8 passed · 1 failed · 1 errored", leading with how far it got when it stopped early. */
export function runCounts(c: RunRow['counts']): string {
  const parts = [...(c.completed ? [`${c.passed}/${c.completed} passed`] : []), ...(c.failed ? [`${c.failed} failed`] : []), ...(c.infraErrors ? [`${c.infraErrors} errored`] : [])];
  if (c.completed + c.infraErrors < c.scheduled) parts.unshift(`stopped at ${c.completed} of ${c.scheduled}`);
  return parts.join(' · ');
}

export const CHECK_LABEL: Record<CodeCheck, string> = {
  'hidden-tests': 'hidden tests pass',
  'other-tests': 'the other tests still pass',
  'no-weakened-test': 'no test weakened or removed',
  'pr-green': 'PR opened, CI green',
  'threads-answered': 'review threads answered',
  'qa-proof': 'QA proof attached',
};

export { taskWhyLine } from '../../ui/work-test.logic.ts';

/** The status glyphs: ✓ done, ✗ not done, ◐ some right, ● live, ○ waiting or no result, ▲ ▼ = a move. */
export type Mark = { glyph: '✓' | '✗' | '◐' | '●' | '○' | '▲' | '▼' | '='; tone: 'bone' | 'blood' | 'fog' | 'grave' };

/** A task is done in a run when more than half its tries that ran passed: the engine's rule for a task that flipped. */
export const taskDone = (cells: { outcome: TrialOutcome | 'not-run' }[]): boolean => {
  const ran = cells.filter((c) => c.outcome === 'pass' || c.outcome === 'fail').length;
  const passed = cells.filter((c) => c.outcome === 'pass').length;
  return ran > 0 && passed * 2 > ran;
};

/**
 * Fix it on a finished result: a task not done with a failed try the agent can read. Errors and tries that never ran
 * give it nothing to fix, and a run without the skill tested no skill, so it never offers Fix it.
 */
export const fixWanted = (going: boolean, grid: RunView['grid'], without = false): boolean =>
  !without && !going && grid.some((row) => !taskDone(row.cells) && row.cells.some((c) => c.outcome === 'fail'));

/** The mode a run says beside its name: runs without the skill are always marked; runs with it, the usual case, are not. */
export const WITHOUT_WORD = 'without the skill';

/** The result's line under its title: "Does it do the job? · without the skill · 12 Dec · Claude · opus". */
export function resultSubtitle(m: Pick<RunView['manifest'], 'createdAt' | 'agent' | 'model' | 'without'>, day: (iso: string) => string): string {
  // A model the agent's name already says ("Scripted agent · scripted") is said once.
  const model = m.model && !m.agent.toLowerCase().includes(m.model.toLowerCase()) ? [m.model] : [];
  return ['Does it do the job?', ...(m.without ? [WITHOUT_WORD] : []), day(m.createdAt), m.agent, ...model].join(' · ');
}

/**
 * Why Fix it can't edit a skill, or null when it can: the drawer's rule (a built-in, a read-only copy, an imported
 * skill whose edits go to a draft). A skill that isn't here can't be fixed either.
 */
export function fixOff(d: Pick<SkillDetail, 'builtIn' | 'readOnly' | 'imported'> | null): string | null {
  if (!d) return 'This skill isn\'t here to fix.';
  if (d.builtIn) return 'A built-in skill: your agent ships it, so Fix it can\'t edit it.';
  if (d.readOnly) return d.readOnly;
  if (d.imported) return 'Added from GitHub: edit it as a draft in its drawer.';
  return null;
}

/** A work test's judge scores each task against its "done when", out of 4: "Judge 4/4". */
const JUDGE = 'Judge';

/** A grade's name in the transcript: the rubric's criterion, or "Judge" for a work test's judge. */
export const gradeLabel = (criterion: string, criteria: Record<string, string>): string => criteria[criterion] ?? (criterion === 'done-when' ? JUDGE : criterion);

/** Tasks done of the tasks in the run: the result's one number, "2/3 done". */
export function tasksDone(grid: RunView['grid']): { done: number; of: number; text: string } {
  const done = grid.filter((row) => taskDone(row.cells)).length;
  return { done, of: grid.length, text: `${done}/${grid.length} done` };
}

/** Tasks not done first, then tasks with errored tries, then the rest; order kept within each. */
export function failuresFirst(grid: RunView['grid']): RunView['grid'] {
  const rank = (row: RunView['grid'][number]): number => (!taskDone(row.cells) && row.cells.some((c) => c.outcome === 'fail') ? 0 : row.cells.some((c) => c.outcome === 'errored') ? 1 : 2);
  return grid.map((row, i) => ({ row, i })).sort((a, b) => rank(a.row) - rank(b.row) || a.i - b.i).map((x) => x.row);
}

/** The try a task opens on: its first failed try, else its first errored, else its first that ran. Null while none has. */
export function rowTrial(row: Pick<RunView['grid'][number], 'cells'>): number | null {
  const ran = (o: TrialOutcome | 'not-run') => o !== 'queued' && o !== 'not-run';
  return (row.cells.find((c) => c.outcome === 'fail') ?? row.cells.find((c) => c.outcome === 'errored') ?? row.cells.find((c) => ran(c.outcome)))?.attempt ?? null;
}

/**
 * This result against the last run it can be compared with, in tasks: "vs last run ▲ +1", "vs last run ▼ −1",
 * "vs last run: same". When the tasks, the agent or the model changed, the run is a new baseline: "tasks changed: new
 * baseline". Null for a first run, or while it runs.
 */
export function vsLastRun(c: RunView['compare']): (Mark & { text: string; tip: string }) | null {
  if (!c) return null;
  if (!c.comparable) {
    if (c.first) return null;
    const cohort = /different cohort \((.*)\)\.?$/.exec(c.reason)?.[1];
    const what = cohort === undefined ? 'last run stopped early'
      : /suite v\d+|task set/.test(cohort) ? 'tasks changed'
      : /^model |· model /.test(cohort) ? 'model changed'
      : /backend|harness/.test(cohort) ? 'agent changed'
      : /graders/.test(cohort) ? 'grading changed' : 'setup changed';
    return { glyph: '○', tone: 'fog', text: `${what}: new baseline`, tip: 'Nothing earlier ran on the same tasks and agent to the end, so this run is the one later runs compare with.' };
  }
  const up = c.flipped.filter((f) => f.to === 'pass').length;
  const down = c.flipped.filter((f) => f.to === 'fail').length;
  const delta = up - down;
  const tip = c.flipped.length
    ? c.flipped.map((f) => `${f.task}: ${f.to === 'pass' ? 'now done' : 'no longer done'}`).join(' · ')
    : 'The same tasks were done as last run.';
  if (delta > 0) return { glyph: '▲', tone: 'bone', text: `vs last run ▲ +${delta}`, tip };
  if (delta < 0) return { glyph: '▼', tone: 'blood', text: `vs last run ▼ −${-delta}`, tip };
  return { glyph: '=', tone: 'fog', text: up ? `vs last run = ${up} up, ${down} down` : 'vs last run = same', tip };
}

/** The skill a test is about: the skill itself, or the workflow's own skill (`bald-mode/playbooks/bug-fix.md` → bald-mode). */
export function testSkill(target: { kind: 'skill' | 'workflow'; id: string } | null, skills: string[]): string | null {
  if (target?.kind === 'skill') return target.id;
  const own = target?.id.replace(/^built:/, '').split('/')[0];
  if (own && skills.includes(own)) return own;
  return skills[0] ?? null;
}

/** The skill a suite row belongs to, for its draft link: a skill suite's skill, else the workflow's first skill. */
const suiteSkill = (s: Pick<EvalsView['suites'][number], 'skills' | 'title' | 'targetKind'>): string => s.skills[0] ?? s.title;

/** Drafts waiting for you: suites the agent is writing, or whose latest tasks are not run yet. */
export function waitingDrafts(suites: EvalsView['suites']): { suiteId: string; skill: string; text: string; live: boolean }[] {
  return suites
    .filter((s) => s.status === 'drafting' || s.status === 'draft')
    .map((s) => ({
      suiteId: s.id,
      skill: suiteSkill(s),
      live: s.status === 'drafting',
      text: s.status === 'drafting' ? 'The agent is writing tasks' : `${s.tasks} task${s.tasks === 1 ? '' : 's'} to look over before they run`,
    }));
}

/** One line of history across skills: a "does the job" run, or a skill's latest "uses it" check. Newest first. */
export type HistoryRow =
  | { kind: 'job'; key: string; runId: string; skill: string; title: string; result: string; mark: Mark; at: string; spendUsd: number | null; going: boolean; without: boolean }
  | { kind: 'picks'; key: string; skill: string; result: string; mark: Mark; at: string; spendUsd: number | null; going: boolean };

/** A run's row: its tries while it goes, else tasks done ("3/3 done", as its result says). A stopped or errored run is never a pass. */
function jobResult(r: Pick<RunRow, 'status' | 'partial' | 'counts' | 'tasks' | 'verdict'>): { result: string; mark: Mark } {
  const c = r.counts;
  if (runGoing(r.status)) return { result: `${c.completed + c.infraErrors} of ${c.scheduled} tries done`, mark: { glyph: '●', tone: 'fog' } };
  if (r.status === 'errored') return { result: 'Errored', mark: { glyph: '✗', tone: 'blood' } };
  if (r.status === 'interrupted') return { result: `Stopped · ${c.completed} of ${c.scheduled} tries ran`, mark: { glyph: '○', tone: 'grave' } };
  const text = `${r.tasks.done}/${r.tasks.of} done`;
  if (r.verdict === 'pass') return { result: text, mark: { glyph: '✓', tone: 'bone' } };
  if (r.verdict === 'fail') return { result: text, mark: { glyph: '✗', tone: 'blood' } };
  return { result: r.partial ? `Partial · ${text}` : text, mark: { glyph: '○', tone: 'fog' } };
}

/** A quick check's row: "4/6 right", with ▲ ▼ against the check before it. */
function picksResult(s: CheckSummary): { result: string; mark: Mark } | null {
  if (s.running && !s.last) return { result: 'Running', mark: { glyph: '●', tone: 'fog' } };
  if (!s.last) return null;
  const base = `${s.last.right}/${s.last.total} right`;
  const move = s.before ? s.last.right - s.before.right : 0;
  const result = s.before && move ? `${base} · ${move > 0 ? `▲ +${move}` : `▼ −${-move}`}` : base;
  const mark: Mark = s.running ? { glyph: '●', tone: 'fog' }
    : s.last.right === s.last.total && !s.last.errors ? { glyph: '✓', tone: 'bone' }
    : s.last.right === 0 ? { glyph: '✗', tone: 'blood' }
    : { glyph: '◐', tone: 'fog' };
  return { result, mark };
}

/** Every test across skills, newest first: each "does the job" run and each skill's latest "uses it" check. */
export function historyRows(view: Pick<EvalsView, 'runs' | 'suites'>, checks: CheckSummary[]): HistoryRow[] {
  const suites = new Map(view.suites.map((s) => [s.id, s]));
  const jobs: HistoryRow[] = view.runs.map((r) => {
    const s = suites.get(r.suite);
    return { kind: 'job', key: `job:${r.id}`, runId: r.id, skill: s ? suiteSkill(s) : r.suite, title: s?.title ?? r.suite, ...jobResult(r), at: r.createdAt, spendUsd: r.spendUsd, going: runGoing(r.status), without: r.without === true };
  });
  const picks: HistoryRow[] = checks.flatMap((s) => {
    const p = picksResult(s);
    return p ? [{ kind: 'picks' as const, key: `picks:${s.skill}`, skill: s.skill, ...p, at: s.last?.at ?? new Date(0).toISOString(), spendUsd: s.last?.costUsd ?? null, going: s.running }] : [];
  });
  return [...jobs, ...picks].sort((a, b) => Number(b.going) - Number(a.going) || b.at.localeCompare(a.at));
}

/**
 * The Tests place's summary: "1 running · 2 drafts waiting · $3.40 spent on 4 runs". The spend counts every row the
 * list shows, quick tests too; a finished row whose agent never said its cost is counted apart, never as $0.
 */
export function testsSummary(rows: HistoryRow[], drafts: number): string {
  const running = rows.filter((r) => r.going).length;
  const known = rows.filter((r) => r.spendUsd !== null);
  const unknown = rows.filter((r) => r.spendUsd === null && !r.going).length;
  const spent = known.reduce((sum, r) => sum + (r.spendUsd ?? 0), 0);
  return [
    ...(running ? [`${running} running`] : []),
    ...(drafts ? [`${drafts} draft${drafts === 1 ? '' : 's'} waiting`] : []),
    ...(known.length ? [`${money(spent)} spent on ${known.length} run${known.length === 1 ? '' : 's'}`] : []),
    ...(unknown ? [`${unknown} cost unknown`] : []),
  ].join(' · ');
}

/** A history row's Test column: "Does the job", "Does the job · without the skill", or "Uses it". */
export const historyTest = (r: HistoryRow): string => (r.kind === 'job' ? (r.without ? `Does the job · ${WITHOUT_WORD}` : 'Does the job') : 'Uses it');

/** One point of a test's score over time, as a chip: its date, tries passed, and whether it is the one on screen. */
export type ScoreChip = { run: string; date: string; text: string; mark: Mark; current: boolean; hollow: boolean; baseline: boolean; without: boolean; ratio: number };

/**
 * The test's score over time, oldest first; `baseline` marks a point where the tasks or agent changed since the run
 * before it in the same mode, and `without` a run without the skill.
 */
export function scoreChips(view: Pick<ScoreView, 'points' | 'gaps'>, current: string, day: (iso: string) => string): ScoreChip[] {
  const gaps = new Set(view.gaps.map((g) => g.before));
  return view.points.map((p: ScorePoint) => ({
    run: p.run,
    date: day(p.date),
    text: `${p.completion.passed}/${p.completion.ran}`,
    mark: p.verdict === 'pass' ? { glyph: '✓', tone: 'bone' } : p.verdict === 'fail' ? { glyph: '✗', tone: 'blood' } : { glyph: '○', tone: 'fog' },
    current: p.run === current,
    hollow: p.status !== 'complete',
    baseline: gaps.has(p.run),
    without: p.without === true,
    ratio: p.completion.ran > 0 ? p.completion.passed / p.completion.ran : 0,
  }));
}

/** Where a point's hover label hangs so it never runs past the chart's edge: from the left third, the right third, or centred. */
export const labelSide = (i: number, n: number): 'start' | 'middle' | 'end' => (n < 3 ? (i === 0 ? 'start' : 'end') : i < n / 3 ? 'start' : i >= (2 * n) / 3 ? 'end' : 'middle');

/** A task's one quiet line under its title when it is done or still going: "2/3 tries passed", "Running", "Waiting". */
export function taskLine(cells: { outcome: TrialOutcome | 'not-run' }[]): string {
  const ran = cells.filter((c) => c.outcome === 'pass' || c.outcome === 'fail').length;
  const passed = cells.filter((c) => c.outcome === 'pass').length;
  if (cells.some((c) => c.outcome === 'running')) return ran ? `${passed}/${ran} tries passed · running` : 'Running';
  if (ran === 0) return cells.some((c) => c.outcome === 'errored') ? 'Errored' : cells.some((c) => c.outcome === 'cancelled') ? 'Cancelled' : 'Waiting';
  return `${passed}/${ran} ${ran === 1 ? 'try' : 'tries'} passed`;
}

/** A running try's step, as its row draws it: the icon by its kind, the first line of its words. */
export type LiveStepRow = Pick<TimelineRow, 'icon' | 'text' | 'tone' | 'kind'> & { key: number };

/**
 * What a running try is doing now: its newest steps (a tool, the skill loaded, the agent's words), first line each,
 * newest last; never a refused connection or a grade. Before the agent has done anything, its first setup step
 * ("An empty folder"), so the row never sits on a bare "Starting". Empty before anything happened at all.
 */
export function liveSteps(events: TrialEvent[], startedAt: string | null, shown = 3): LiveStepRow[] {
  const first = (text: string) => text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  const said = timeline(events, startedAt, 'running').rows
    .filter((r) => r.kind !== 'grade' && r.kind !== 'network')
    .map((r, key) => ({ key, icon: r.icon, text: first(r.text), tone: r.tone, kind: r.kind }))
    .filter((r) => r.text);
  if (said.length) return said.slice(-shown);
  const setup = events.find((e) => e.kind === 'setup');
  return setup && first(setup.text) ? [{ key: -1, icon: 'setup', text: first(setup.text), tone: 'quiet', kind: 'setup' }] : [];
}

type MetaCell = { outcome: TrialOutcome | 'not-run'; seconds?: number | null | undefined; costUsd?: number | null | undefined; doneWhen?: number | 'unknown' | null | undefined };

/**
 * A finished task's one quiet line: time · cost · Judge 3/4 for one try, "2/3 tries passed · 2 min · $0.12" for
 * several. Unknown cost is left out, never shown as $0. Null while it waits or runs: the row says that itself.
 */
export function taskMeta(cells: MetaCell[]): string | null {
  const ran = cells.filter((c) => c.outcome === 'pass' || c.outcome === 'fail' || c.outcome === 'errored');
  if (ran.length === 0 || cells.some((c) => c.outcome === 'running')) return null;
  const seconds = ran.reduce<number | null>((n, c) => (typeof c.seconds === 'number' ? (n ?? 0) + c.seconds : n), null);
  const costs = ran.map((c) => c.costUsd);
  const cost = costs.every((c) => typeof c === 'number') ? costs.reduce<number>((n, c) => n + (c ?? 0), 0) : null;
  const only = cells.length === 1 ? cells[0] : undefined;
  const judge = only && typeof only.doneWhen === 'number' ? `${JUDGE} ${only.doneWhen}/4` : only?.doneWhen === 'unknown' ? `${JUDGE}: can't tell` : null;
  return [only ? null : taskLine(cells), seconds === null ? null : duration(seconds), cost === null ? null : money(cost), judge].filter(Boolean).join(' · ') || null;
}

/** A transcript's title: the task alone, or "· Try 2" when the task ran more than once. */
export const tryTitle = (title: string, attempt: number, tries: number): string => (tries > 1 ? `${title} · Try ${attempt}` : title);

/** The setup fold's line in plain words: "Set up · 3 steps", never the engine's "Sandbox ready". */
export const setupWords = (line: string): string => line.replace(/^Sandbox ready\b/, 'Set up');

/**
 * A grade on the transcript card, said once: "Judge 4/4" and the judge's why without its own "Done:" in front
 * ("Judge 4/4 · Each day gets one goal"); a rubric grade "Root cause 1/4". Unknown: "Judge: can't tell".
 */
export function gradeLine(g: { criterion: string; score: number | 'unknown'; why: string }, criteria: Record<string, string>): { head: string; why: string } {
  const label = gradeLabel(g.criterion, criteria);
  const head = g.score === 'unknown' ? `${label}: can't tell` : `${label} ${g.score}/4`;
  const bare = g.why.trim().replace(/^done\s*:\s*/i, '');
  return { head, why: bare ? `${bare.charAt(0).toUpperCase()}${bare.slice(1)}` : '' };
}
