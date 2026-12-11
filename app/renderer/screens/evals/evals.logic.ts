// The Evals screen's pure half: how runs, trials and costs read, the task × trial grid, the transcript's badges,
// the v1 → v2 diff, and the inline edits of a suite. No React, so tests import it.
import type { CodeCheck, EvalSuite, EvalTask, RunStatus, ScorePoint, SuiteContent, TrialEvent, TrialOutcome } from '../../../../src/engine/model.ts';
import type { CriterionScore, EvalTarget, EvalsView, RunRow, RunView, SkillEvidence, StudioView, TaskWhy } from '../../../../src/engine/types.ts';
import { diffLines, type DiffLine } from '../../ui/diff.logic.ts';

/** Money as the agent reported it. Unknown is said, never shown as zero. */
export const money = (usd: number | null | undefined): string => (usd === null || usd === undefined ? 'unknown' : `$${usd < 0.01 && usd > 0 ? usd.toFixed(3) : usd.toFixed(2)}`);

/** A length of time in words; unknown when nothing measured it. */
export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'unknown';
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** One cell of the task × trial grid: ✓ pass, ✗ fail, … running, ! errored, ○ waiting. Shape and word, so it reads without colour. */
export const CELL: Record<TrialOutcome | 'not-run', { glyph: string; word: string; tone: 'bone' | 'blood' | 'fog' | 'grave' }> = {
  pass: { glyph: '✓', word: 'pass', tone: 'bone' },
  fail: { glyph: '✗', word: 'fail', tone: 'blood' },
  running: { glyph: '…', word: 'running', tone: 'fog' },
  errored: { glyph: '!', word: 'errored', tone: 'blood' },
  queued: { glyph: '○', word: 'queued', tone: 'grave' },
  cancelled: { glyph: '–', word: 'cancelled', tone: 'grave' },
  'not-run': { glyph: '○', word: 'not run', tone: 'grave' },
};

/** What a run's status says. A partial run is never a pass. */
export function runStatusWord(status: RunStatus, partial: boolean): string {
  if (status === 'interrupted') return partial ? 'Interrupted · partial' : 'Interrupted';
  if (status === 'complete') return 'Complete';
  if (status === 'errored') return 'Errored';
  if (status === 'running' || status === 'waiting') return 'Running';
  return 'Queued';
}

export const runGoing = (status: RunStatus): boolean => status === 'running' || status === 'queued' || status === 'waiting';

export type DraftTarget = { label: string; group: 'Maps' | 'Skills'; target: EvalTarget };

/** What the Evals screen's Draft eval offers: each playbook workflow and each skill with no suite yet. */
export function draftTargets(workflows: { id: string; title: string }[], evidence: SkillEvidence[], suites: EvalsView['suites']): DraftTarget[] {
  const has = (kind: EvalTarget['kind'], title: string) => suites.some((s) => s.targetKind === kind && s.title === title);
  return [
    ...workflows.filter((w) => !has('workflow', w.title)).map((w): DraftTarget => ({ label: w.title, group: 'Maps', target: { kind: 'workflow', id: w.id } })),
    ...evidence.filter((e) => e.suites.length === 0 && !has('skill', e.skill)).map((e): DraftTarget => ({ label: e.skill, group: 'Skills', target: { kind: 'skill', id: e.skill } }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}

/** "stopped at 2 of 15 · 1/2 passed · 1 failed"; a full run is "7/8 passed · 1 failed · 1 errored". */
export function runCounts(c: RunRow['counts']): string {
  const parts = [...(c.completed ? [`${c.passed}/${c.completed} passed`] : []), ...(c.failed ? [`${c.failed} failed`] : []), ...(c.infraErrors ? [`${c.infraErrors} errored`] : [])];
  // A run that stopped early leads with how far it got, so 4/4 never reads as a full pass. Errored trials did run.
  if (c.completed + c.infraErrors < c.scheduled) parts.unshift(`stopped at ${c.completed} of ${c.scheduled}`);
  return parts.join(' · ');
}

/** The transcript's badge for a step of a trial's timeline. Refusals and failures are blood; the rest are quiet. */
export function eventBadge(e: Pick<TrialEvent, 'kind' | 'ok'>): { label: string; tone: 'blood' | 'handle' | 'outline' } {
  const LABEL: Record<TrialEvent['kind'], string> = {
    setup: 'SETUP', skill: 'SKILL', agent: 'AGENT', tool: 'TOOL', refused: 'REFUSED', pr: 'PR', network: 'NETWORK', limit: 'LIMIT', check: 'CHECK', grade: 'JUDGE', error: 'ERROR',
  };
  const tone = e.kind === 'refused' || e.kind === 'error' || e.ok === false ? 'blood' : e.kind === 'skill' || e.kind === 'pr' || e.kind === 'check' || e.kind === 'grade' ? 'handle' : 'outline';
  return { label: LABEL[e.kind], tone };
}

/** The diff between the version this one was edited from and this one, for "v1 → v2". Null when there is none. */
export function versionDiff(view: Pick<StudioView, 'lines' | 'previous'>): DiffLine[] | null {
  if (!view.previous) return null;
  return diffLines(view.previous.lines.join('\n'), view.lines.join('\n')).filter((l) => l.kind !== 'same');
}

/** Whether Eval Studio should keep reading: the agent is working or waiting, or a Test draft is going. */
export const studioBusy = (view: StudioView): boolean =>
  view.agent.status === 'running' || view.agent.status === 'waiting' || view.test?.status === 'running';

/** The pass policy in words. */
export const passPolicyLine = (p: SuiteContent['passPolicy']): string => `Passes when at least ${Math.round(p.completionAtLeast * 100)}% of trials pass`;

/**
 * The tools a trial's agent may use, as things a person grants: "read files, edit files, search and run commands".
 * Think and other are no permission anyone grants, so they are left out; null when nothing is left. The engine's
 * `toolWords` (src/engine/evals/suite.ts) says the same.
 */
export function toolsWords(tools: readonly string[]): string | null {
  const has = (t: string) => tools.includes(t);
  const words = [
    has('read') ? 'read files' : null,
    has('edit') ? 'edit files' : null,
    has('delete') && has('move') ? 'delete or move files' : has('delete') ? 'delete files' : has('move') ? 'move files' : null,
    has('search') ? 'search' : null,
    has('execute') ? 'run commands' : null,
    has('fetch') ? 'fetch web pages' : null,
  ].filter((w) => w !== null);
  return words.length === 0 ? null : words.length === 1 ? words[0] ?? null : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** The limits in words: per trial time, the run's spend, and what the agent may do, when it may do anything. */
export const limitsLine = (l: SuiteContent['limits']): string => {
  const may = toolsWords(l.tools);
  return `${l.minutes} min a trial · up to ${money(l.spendUsd)} a run${may ? ` · the agent can ${may}` : ''}`;
};

export const CHECK_LABEL: Record<CodeCheck, string> = {
  'hidden-tests': 'hidden tests pass',
  'other-tests': 'the other tests still pass',
  'no-weakened-test': 'no test weakened or removed',
  'pr-green': 'PR opened, CI green',
  'threads-answered': 'review threads answered',
  'qa-proof': 'QA proof attached',
};

/**
 * The code checks an approval binds, in the run page's words: "QA proof attached", and "· 3 of 5 tasks" when not every
 * task runs it.
 */
export function approvalCheckLines(checks: { check: CodeCheck; tasks: number }[], tasks: number): { check: CodeCheck; text: string }[] {
  return checks.map((c) => ({ check: c.check, text: `${CHECK_LABEL[c.check]}${c.tasks < tasks ? ` · ${c.tasks} of ${tasks} tasks` : ''}` }));
}

/** Whether a trial must prove it QA'd its fix, said before approving. */
export function qaProofLine(checks: { check: CodeCheck; tasks: number }[]): { text: string; required: boolean } {
  return checks.some((c) => c.check === 'qa-proof' && c.tasks > 0)
    ? { text: 'QA proof required: the PR must hold the real test output, or the trial fails.', required: true }
    : { text: 'QA proof isn\'t checked.', required: false };
}

/**
 * Why trials failed, one line per check, most common first. A detail shows only for the trials that saw it: "QA proof
 * missing or wrong in 3 trials: 2 × the PR reported 3 passing tests, but the final repo has 4 · 1 × the PR has no
 * test output".
 */
export function failureLines(failures: { check: CodeCheck; trials: number; details: { text: string; trials: number }[] }[]): string[] {
  return failures.slice(0, 3).map((f) => {
    const head = `${CHECK_FAILED[f.check]} in ${f.trials} trial${f.trials === 1 ? '' : 's'}`;
    const seen = f.details.filter((d) => d.text);
    const only = seen.length === 1 && seen[0]?.trials === f.trials ? seen[0] : null;
    if (only) return `${head}: ${only.text}`;
    if (!seen.length) return head;
    const shown = seen.slice(0, 3).map((d) => `${d.trials} × ${d.text}`);
    const rest = seen.length - shown.length;
    return `${head}: ${shown.join(' · ')}${rest > 0 ? ` · ${rest} more` : ''}`;
  });
}

/** A code check's name in the run's check summary. */
const CHECK_SHORT: Record<CodeCheck, string> = {
  'hidden-tests': 'hidden tests',
  'other-tests': 'other tests',
  'no-weakened-test': 'no weakened tests',
  'pr-green': 'CI green',
  'threads-answered': 'review threads answered',
  'qa-proof': 'QA proof',
};

/**
 * The run's code checks, one short entry each, in the order trials ran them: "hidden tests 3/3", "QA proof 0/3".
 * `failed` marks a check some trial failed, so 0 of 3 passing every check reads as which check, not as no work done.
 */
export function checkSummary(checks: RunView['checks']): { check: CodeCheck; text: string; failed: boolean }[] {
  return checks.map((c) => ({ check: c.check, text: `${CHECK_SHORT[c.check]} ${c.passed}/${c.ran}`, failed: c.passed < c.ran }));
}

/** An inline edit of the latest version, as Eval Studio's fields make them. */
export type SuiteEdit =
  | { kind: 'task'; id: string; field: 'title' | 'prompt' | 'expected'; value: string }
  | { kind: 'task-kind'; id: string; value: EvalTask['kind'] }
  | { kind: 'remove-task'; id: string }
  | { kind: 'trials'; value: number }
  | { kind: 'minutes'; value: number }
  | { kind: 'spend'; value: number }
  | { kind: 'pass'; value: number }
  | { kind: 'weight'; id: string; value: number };

/** The content after one edit. The engine checks it again when it is saved. */
export function applyEdit(content: SuiteContent, edit: SuiteEdit): SuiteContent {
  const task = (id: string, change: (t: EvalTask) => EvalTask): SuiteContent => ({ ...content, tasks: content.tasks.map((t) => (t.id === id ? change(t) : t)) });
  switch (edit.kind) {
    case 'task': return task(edit.id, (t) => ({ ...t, [edit.field]: edit.value }));
    case 'task-kind': return task(edit.id, (t) => ({ ...t, kind: edit.value }));
    case 'remove-task': return { ...content, tasks: content.tasks.filter((t) => t.id !== edit.id) };
    case 'trials': return { ...content, trialsPerTask: edit.value };
    case 'minutes': return { ...content, limits: { ...content.limits, minutes: edit.value } };
    case 'spend': return { ...content, limits: { ...content.limits, spendUsd: edit.value } };
    case 'pass': return { ...content, passPolicy: { completionAtLeast: edit.value } };
    case 'weight': return { ...content, rubric: content.rubric.map((c) => (c.id === edit.id ? { ...c, weight: edit.value } : c)) };
  }
}

/** Only the content of a suite version: what the digest covers and `editSuite` takes. */
export const contentOf = (s: SuiteContent): SuiteContent => ({
  target: s.target, tasks: s.tasks, rubric: s.rubric, graders: s.graders, trialsPerTask: s.trialsPerTask, limits: s.limits, passPolicy: s.passPolicy,
});

/** The suite's status line in Eval Studio's header. */
export function studioLine(view: StudioView): string {
  const s = view.suite;
  if (!s) return view.agent.status === 'failed' ? 'The agent stopped before it drafted a suite.' : '';
  // A draft's mark says Draft, so the line doesn't; an approved one names who. Trials per task has its own field.
  const status = s.status === 'approved' ? [`approved by ${s.approval?.by ?? 'you'}`] : [];
  return [`v${s.version}`, ...status, `${s.tasks.length} task${s.tasks.length === 1 ? '' : 's'}`].join(' · ');
}

/** A line of the drafting conversation as Eval Studio shows it: Skiller's briefs in a sentence, the suite block out of replies. */
export function conversationText(e: { role: 'user' | 'assistant' | 'tool'; text: string }): { who: string; text: string } {
  if (e.role === 'user') {
    const request = /\nRequest: ([\s\S]*)$/.exec(e.text)?.[1];
    if (e.text.startsWith('[skiller:revise]') && request) return { who: 'You', text: request.trim() };
    const first = e.text.split('\n')[0] ?? '';
    if (first.startsWith('[skiller:')) return { who: 'Skiller', text: first.replace(/^\[skiller:[a-z]+\]\s*/, '') };
    return { who: 'You', text: e.text };
  }
  if (e.role === 'assistant') {
    // The suite itself shows on the right, so its block is dropped from the reply rather than pointed at.
    const text = e.text.replace(/```skiller-suite[\s\S]*?(```|$)/g, '').trim() || 'Drafted the suite.';
    return { who: 'Agent', text };
  }
  return { who: 'Tool', text: e.text };
}

/** The status glyphs every eval screen uses: ✓ pass, ✗ fail, ● live, ○ waiting or no verdict, ▲ ▼ ◆ = a move. */
export type Mark = { glyph: '✓' | '✗' | '●' | '○' | '▲' | '▼' | '◆' | '='; tone: 'bone' | 'blood' | 'fog' | 'grave' };

/**
 * The run's verdict against the suite's pass policy, as a glyph and one word: Pass, Fail, Smoke test (one trial), or No
 * verdict (a partial or incomplete run, never a pass). `why` says what the word stands for, for a tip.
 */
export function runVerdict(p: Pick<ScorePoint, 'verdict' | 'why' | 'smoke'>): Mark & { word: 'Pass' | 'Fail' | 'Smoke test' | 'No verdict'; why: string } {
  if (p.verdict === 'pass') return { glyph: '✓', tone: 'bone', word: 'Pass', why: 'Per the pass policy: a trial passes when every code check passes.' };
  if (p.verdict === 'fail') return { glyph: '✗', tone: 'blood', word: 'Fail', why: 'Per the pass policy: a trial passes when every code check passes.' };
  // "No verdict" beside "1 of 1 trial passed" read as a contradiction: a one-trial run says what it is.
  if (p.smoke) return { glyph: '○', tone: 'fog', word: 'Smoke test', why: p.why ?? 'A one-trial run: a smoke test, not evidence.' };
  return { glyph: '○', tone: 'fog', word: 'No verdict', why: p.why ?? 'This run has no verdict.' };
}

/** The all-checks number, by its one name: "0 of 2 trials passed". A trial passes when every code check passes. */
export const trialsPassed = (c: Pick<ScorePoint['completion'], 'passed' | 'ran'>): string => `${c.passed} of ${c.ran} trial${c.ran === 1 ? '' : 's'} passed`;

/**
 * This run against the earlier comparable one, as a glyph: ▲ more trials passed (or as many and a higher rubric), ▼
 * fewer (or as many and a lower rubric), ◆ one up and the other down, = neither moved. The numbers go in `tip`. Null
 * for a first run; a run that can't be compared says so with ○.
 */
export function runMove(score: Pick<ScorePoint, 'completion' | 'rubric' | 'smoke'>, c: RunView['compare']): (Mark & { text: string; tip: string }) | null {
  // A smoke test is no evidence: no ▲ or ▼ against a full run.
  if (!c || score.smoke) return null;
  if (!c.comparable) return c.first ? null : { glyph: '○', tone: 'grave', text: 'not comparable', tip: c.reason };
  const rate = (x: { passed: number; ran: number }) => (x.ran ? x.passed / x.ran : 0);
  const sign = (a: number | null, b: number | null) => (a === null || b === null ? 0 : Math.sign(b - a));
  const passes = sign(rate(c.was.completion), rate(score.completion));
  const rubric = sign(c.was.rubric.score, score.rubric.score);
  const mark: Mark = passes !== 0 && rubric !== 0 && passes !== rubric ? { glyph: '◆', tone: 'fog' }
    : passes > 0 || (passes === 0 && rubric > 0) ? { glyph: '▲', tone: 'bone' }
    : passes < 0 || (passes === 0 && rubric < 0) ? { glyph: '▼', tone: 'blood' }
    : { glyph: '=', tone: 'fog' };
  return { ...mark, text: `vs #${c.with.number}`, tip: compareLine(score, c) ?? '' };
}

/**
 * A criterion's short name for its row: the criterion itself when it is already short, else its id in words
 * ("red-loop-first" → "Red loop first"). `long`: the full text says more, so it sits one ▸ away.
 */
export function criterionName(c: Pick<CriterionScore, 'id' | 'criterion'>): { name: string; long: boolean } {
  if (c.criterion.trim().split(/\s+/).length <= 6) return { name: c.criterion, long: false };
  const words = c.id.replace(/[-_]+/g, ' ').trim();
  return { name: words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : c.criterion.split(/\s+/).slice(0, 4).join(' '), long: true };
}

/** A criterion's met and average for its row: "2/2" and "3.5", "—" when no trial scored it. `short`: some trial missed it. */
export function criterionCells(c: Pick<CriterionScore, 'scored' | 'met' | 'average'>): { met: string; average: string; short: boolean } {
  if (!c.scored) return { met: '—', average: '—', short: false };
  return { met: `${c.met}/${c.scored}`, average: c.average === null ? '—' : String(c.average), short: c.met < c.scored };
}

/** A row of Evals' Runs table: how it ended, as a glyph and a short label. A partial run is never a pass. */
export function runRowStatus(r: Pick<RunRow, 'status' | 'partial' | 'counts'> & Partial<Pick<RunRow, 'verdict' | 'smoke'>>): Mark & { text: string } {
  const c = r.counts;
  if (runGoing(r.status)) return { glyph: '●', tone: 'fog', text: `${c.completed + c.infraErrors} of ${c.scheduled} done` };
  if (r.status === 'errored') return { glyph: '✗', tone: 'blood', text: 'Errored' };
  // A stopped run says how much of it ran: "1/1" would read as a full pass.
  if (r.status === 'interrupted') return { glyph: '○', tone: 'grave', text: `Stopped · ${c.completed} of ${c.scheduled} ran` };
  // The run page's verdict leads: 7/9 against a 70% policy is a pass, not a ✗.
  if (r.verdict === 'pass') return { glyph: '✓', tone: 'bone', text: `Pass · ${c.passed}/${c.completed}` };
  if (r.verdict === 'fail') return { glyph: '✗', tone: 'blood', text: `Fail · ${c.passed}/${c.completed}` };
  if (r.smoke) return { glyph: '○', tone: 'fog', text: `Smoke test · ${c.passed}/${c.completed}` };
  // Ran, but judged by nothing (too few trials, an incomplete rubric): as the run page says, never a red ✗.
  if (r.verdict === null) return { glyph: '○', tone: 'fog', text: `No verdict · ${c.passed}/${c.completed}` };
  const all = c.completed > 0 && c.passed === c.completed && c.infraErrors === 0;
  return { glyph: all ? '✓' : '✗', tone: all ? 'bone' : 'blood', text: `${c.passed}/${c.completed}` };
}

/** A notice as a short label, with the rest of it for a tip: "Not tried yet: Test draft runs…" → "Not tried yet". */
export function noticeLabel(text: string): { label: string; tip: string | null } {
  const changed = /^Changed since [^:]+: (.+?)\.?$/.exec(text);
  if (changed?.[1]) return { label: `${changed[1]} changed`, tip: 'Check the tasks still fit it.' };
  const colon = text.indexOf(': ');
  if (colon > 0 && colon <= 40) return { label: text.slice(0, colon), tip: text.slice(colon + 2) };
  const stop = text.indexOf('. ');
  if (stop > 0) return { label: text.slice(0, stop), tip: text.slice(stop + 2) };
  return { label: text.replace(/\.$/, ''), tip: null };
}

/** A " · " line without a part that only repeats an earlier one: "Scripted agent · scripted" → "Scripted agent". */
export function withoutRepeats(line: string): string {
  const parts = line.split(' · ');
  return parts.filter((p, i) => !parts.slice(0, i).some((q) => q.toLowerCase().includes(p.trim().toLowerCase()))).join(' · ');
}

/** Skills changed since the suite was approved, as a short label: "show-me-your-work changed", "3 skills changed". */
export const changedLabel = (names: string[]): string => (names.length === 1 ? `${names[0]} changed` : `${names.length} skills changed`);

/** The task × trial grid with failing tasks first, then tasks with errored trials, then the rest; order kept within each. */
export function failuresFirst(grid: RunView['grid']): RunView['grid'] {
  const rank = (row: RunView['grid'][number]): number => (row.cells.some((c) => c.outcome === 'fail') ? 0 : row.cells.some((c) => c.outcome === 'errored') ? 1 : 2);
  return grid.map((row, i) => ({ row, i })).sort((a, b) => rank(a.row) - rank(b.row) || a.i - b.i).map((x) => x.row);
}

// --- The run page in plain words

/**
 * The run's line under its title, after its status word. While it runs: "1 of 3 done · 12s", never "stopped at";
 * spend shows only once the agent reported some.
 */
export function runSubtitle(run: Pick<RunView, 'status' | 'counts' | 'spendUsd' | 'seconds'>): string {
  const spent = run.spendUsd === null ? [] : [`spent ${money(run.spendUsd)}`];
  if (runGoing(run.status)) {
    const done = run.counts.completed + run.counts.infraErrors;
    return [`${done} of ${run.counts.scheduled} done`, ...spent, duration(run.seconds)].join(' · ');
  }
  return [runCounts(run.counts), ...spent, duration(run.seconds)].filter(Boolean).join(' · ');
}

/** The grid's legend: only the marks the grid shows, so a waiting trial's dot is explained and unused marks aren't. */
export function gridLegend(grid: RunView['grid']): string {
  const shown = new Set(grid.flatMap((r) => r.cells.map((c) => c.outcome)));
  const order: (keyof typeof CELL)[] = ['pass', 'fail', 'running', 'queued', 'not-run', 'errored', 'cancelled'];
  const words = new Map<string, string>();
  for (const o of order) {
    if (!shown.has(o)) continue;
    const cell = CELL[o];
    words.set(cell.glyph, words.has(cell.glyph) ? `${words.get(cell.glyph)} or ${cell.word}` : cell.word);
  }
  return [...words].map(([glyph, word]) => `${glyph} ${word}`).join(', ');
}

/** A failed code check, said as what went wrong. */
const CHECK_FAILED: Record<CodeCheck, string> = {
  'hidden-tests': 'Hidden tests fail',
  'other-tests': 'Other tests fail',
  'no-weakened-test': 'A test was weakened',
  'pr-green': 'CI not green',
  'threads-answered': 'Review threads not answered',
  'qa-proof': 'QA proof missing or wrong',
};

/**
 * A failed check's detail as a sentence. CI's detail already is one ("CI stayed red on PR #1 (lint: …)"); an older
 * run's "PR #1: CI red (…)" is said the same way. Other details follow what went wrong after a colon, never in
 * parentheses, so a detail with its own never ends in "))".
 */
function checkFailedLine(check: CodeCheck, detail: string): string {
  const d = detail.trim();
  if (check === 'pr-green') {
    if (/^CI\b/.test(d)) return d;
    const old = /^PR #(\d+): CI (red|running)(?: \(([\s\S]*)\))?$/.exec(d);
    if (old) {
      const why = (old[3] ?? '').replace(/[()]/g, '').trim();
      return `${old[2] === 'red' ? 'CI stayed red' : 'CI never finished'} on PR #${old[1]}${why ? ` (${why})` : ''}`;
    }
  }
  const rest = check === 'other-tests' ? d.replace(/^the (?:fixture|test repository)'s own tests:\s*/, '') : d;
  return rest ? `${CHECK_FAILED[check]}: ${rest}` : CHECK_FAILED[check];
}

/** Why a task failed, in one line: the failed check and what it saw, the trial's reason, or its lowest rubric grade. */
export function taskWhyLine(why: TaskWhy | null): string | null {
  if (!why) return null;
  if (why.kind === 'check') return checkFailedLine(why.check, why.detail);
  if (why.kind === 'reason') return why.text;
  return `Lowest grade ${why.score}/4: ${why.criterion}`;
}

/** The one phrase for a trial with a criterion the judge couldn't score, and what it means. */
const NOT_FULLY_SCORED = 'not fully scored';
export const NOT_FULLY_SCORED_HELP = 'Not fully scored: the judge answered "can\'t tell" on a criterion, left out of the score.';

/** How many trials the judge scored: "trials: 1 fully scored · 2 not fully scored". Zero parts left out. */
export function rubricCountsLine(r: ScorePoint['rubric']): string {
  const parts = [
    ...(r.graded ? [`${r.graded} fully scored`] : []),
    ...(r.unknown ? [`${r.unknown} ${NOT_FULLY_SCORED}`] : []),
    ...(r.ungraded ? [`${r.ungraded} not scored`] : []),
  ];
  return parts.length ? `trials: ${parts.join(' · ')}` : 'no trial scored';
}

/** What "met" means beside each criterion's score. */
export const CRITERION_MET_HELP = 'Met: the judge scored it 3 or 4 of 4.';

/** One rubric criterion's score on the run page: "2/3 trials met · average 3.3/4 · 1 can't tell". */
export function criterionLine(c: Pick<CriterionScore, 'scored' | 'met' | 'unknown' | 'average'>): string {
  const unknown = c.unknown ? [`${c.unknown} can't tell`] : [];
  if (!c.scored) return [c.unknown ? 'no score' : 'not scored', ...unknown].join(' · ');
  return [`${c.met}/${c.scored} trial${c.scored === 1 ? '' : 's'} met`, `average ${c.average ?? '—'}/4`, ...unknown].join(' · ');
}

/** The trial "View trial" opens for a task: its first failed trial, else its first that ran. Null while none has. */
export function rowTrial(row: Pick<RunView['grid'][number], 'cells'>): number | null {
  const ran = (o: TrialOutcome | 'not-run') => o !== 'queued' && o !== 'not-run';
  return (row.cells.find((c) => c.outcome === 'fail') ?? row.cells.find((c) => c.outcome === 'errored') ?? row.cells.find((c) => ran(c.outcome)))?.attempt ?? null;
}

/** This run against the earlier one it can be compared with: "vs run #1: 1/3 → 2/3 passed · rubric 76 → 92". */
export function compareLine(score: Pick<ScorePoint, 'completion' | 'rubric'>, c: RunView['compare']): string | null {
  if (!c) return null;
  if (!c.comparable) return c.first ? null : c.reason;
  const rubric = c.was.rubric.score !== null || score.rubric.score !== null ? ` · rubric ${c.was.rubric.score ?? '—'} → ${score.rubric.score ?? '—'}` : '';
  const flipped = c.flipped.length ? ` · ${c.flipped.length} task${c.flipped.length === 1 ? '' : 's'} flipped` : '';
  return `vs run #${c.with.number}${c.with.status === 'complete' ? '' : ` (${c.with.status})`}: ${c.was.completion.passed}/${c.was.completion.ran} → ${score.completion.passed}/${score.completion.ran} passed${rubric}${flipped}`;
}

/** The workflow whose Before / after compares this run with the earlier one, or null when there is none to open. */
export function compareTarget(run: Pick<RunView, 'target' | 'compare' | 'manifest'>): { entry: string; before: string; after: string } | null {
  if (run.target?.kind !== 'workflow' || !run.compare?.comparable) return null;
  return { entry: run.target.id, before: run.compare.with.run, after: run.manifest.id };
}

/** The run page's one primary action: compare with the earlier run when there is one, else ask the agent to fix a failure. */
export function runPrimary(run: { going: boolean; failed: number; canCompare: boolean }): 'cancel' | 'compare' | 'fix' | null {
  if (run.going) return 'cancel';
  if (run.canCompare) return 'compare';
  return run.failed > 0 ? 'fix' : null;
}

// --- Eval Studio in plain words

/** When the agent's current turn began: the last message it was sent. Null when there is none. */
export function turnStartedAt(agent: Pick<StudioView['agent'], 'entries'>): number | null {
  const at = agent.entries.findLast((e) => e.role === 'user')?.at;
  const t = at ? Date.parse(at) : NaN;
  return Number.isFinite(t) ? t : null;
}

/** A clock for a running step: "0:42", "3:05", "1:02:09". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** "3 tasks × 2 trials = 6 trials ≈ $1.80, ~12 min"; the cost and time only when a Test draft or a run measured a trial. */
export function trialsEstimate(tasks: number, k: number, perTrial: StudioView['perTrial']): string {
  const n = tasks * k;
  const head = `${tasks} task${tasks === 1 ? '' : 's'} × ${k} trial${k === 1 ? '' : 's'} = ${n} trial${n === 1 ? '' : 's'}`;
  const usd = perTrial?.usd ?? null;
  const seconds = perTrial?.seconds ?? null;
  const parts = [...(usd !== null ? [money(Math.round(usd * n * 100) / 100)] : []), ...(seconds !== null ? [`~${duration(seconds * n)}`] : [])];
  if (!parts.length) return `${head} · cost known after a Test draft or a run`;
  return `${head} ≈ ${parts.join(', ')}`;
}

/** Beside Trials per task, short: "= 21 trials", with "≈ $1.98, ~12 min" once a Test draft or a run measured a trial. */
export function trialsTotal(tasks: number, k: number, perTrial: StudioView['perTrial']): string {
  const full = trialsEstimate(tasks, k, perTrial);
  const n = tasks * k;
  const head = `= ${n} trial${n === 1 ? '' : 's'}`;
  const cost = /≈ (.*)$/.exec(full)?.[1];
  return cost ? `${head} ≈ ${cost}` : head;
}

/** A full run up front, beside the action: "A full run: 9 trials ≈ $0.45, ~6 min", or when its cost will be known. */
export function runCostLine(tasks: number, k: number, perTrial: StudioView['perTrial']): string {
  const n = tasks * k;
  const cost = /≈ (.*)$/.exec(trialsEstimate(tasks, k, perTrial))?.[1];
  return `A full run: ${n} trial${n === 1 ? '' : 's'}${cost ? ` ≈ ${cost}` : ' · cost and time known after a Test draft'}`;
}

/** Deep checks' counts: "1 deep check · 2 runs · 3 team runs"; a zero is left out, never "no runs" beside a list of runs. */
export function countsLine(suites: number, runs: number, teamRuns: number): string {
  const n = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`;
  return [n(suites, 'deep check'), runs ? n(runs, 'run') : '', teamRuns ? n(teamRuns, 'team run') : ''].filter(Boolean).join(' · ');
}

/**
 * Where deep checks live. `list`: this list of deep checks, in plain words, beside each skill's Check tab. `check-tab`:
 * each skill's Check tab holds its deep check as a second step under the quick check, and this page is only the history
 * of every run (option B in the #18 proposal). Flip it once the Check tab's Deep check step has landed.
 */
export const DEEP_CHECKS_HOME = 'list' as 'list' | 'check-tab';

/** The view bar's way back to the list, from one deep check or run. */
export const EVALS_LIST_LABEL: string = DEEP_CHECKS_HOME === 'check-tab' ? 'All runs' : 'All deep checks';

/** What a deep check is, in one line, at the top of the list. */
export const DEEP_CHECK_ABOUT = 'Your agent fixes small bugs in a sample repo with a skill. Tests and a judge grade each try.';

/** What this deep check does, in one line, at the top of its page. */
export const deepCheckPurpose = (title: string): string => `Your agent fixes small bugs in a sample repo with ${title}. Tests and a judge grade each try.`;

/**
 * A deep check's state in plain words, and the version Run runs (null: nothing approved to run). An approved version
 * still runs while a newer draft waits for your OK.
 */
export function suiteState(s: Pick<EvalsView['suites'][number], 'status' | 'version' | 'approved'>): { word: string; waiting: boolean; runs: number | null } {
  if (s.status === 'drafting') return { word: 'Your agent is writing it', waiting: false, runs: null };
  if (s.status === 'retired') return { word: 'Retired', waiting: false, runs: null };
  if (s.status === 'approved') return { word: 'Ready to run', waiting: false, runs: s.version };
  return s.approved ? { word: 'Ready to run · changes wait for your OK', waiting: true, runs: s.approved } : { word: 'Waiting for your OK', waiting: true, runs: null };
}

/** Evals' headline: the latest run, how it went, and on what. Null with no runs yet. */
export function latestRunLine(runs: Pick<RunRow, 'number' | 'status' | 'partial' | 'counts' | 'suite' | 'version'>[], titles: Map<string, string>): (Mark & { text: string }) | null {
  const r = runs[0];
  if (!r) return null;
  const s = runRowStatus(r);
  const what = runGoing(r.status) ? s.text : r.status === 'complete' ? `${r.counts.passed} of ${r.counts.completed} trials passed` : s.text;
  return { glyph: s.glyph, tone: s.tone, text: `Run #${r.number} · ${what} · ${titles.get(r.suite) ?? r.suite}` };
}

/** A task card's status line in plain words: should or should not, a regression task, and its reference fix. */
export function taskMeta(task: Pick<EvalTask, 'kind' | 'class' | 'reference'>, ref: 'ok' | 'failed' | 'untested'): { text: string; bad: boolean }[] {
  return [
    // "should" is the default, so only "shouldn't" is said.
    ...(task.kind === 'should-not' ? [{ text: "shouldn't", bad: false }] : []),
    ...(task.class === 'regression' ? [{ text: 'regression: must keep passing', bad: false }] : []),
    // Only what needs you: a reference fix that fails. "No reference fix" is said once above the tasks, not on every card.
    ...(task.reference && ref === 'failed' ? [{ text: 'reference fix fails its checks', bad: true }] : []),
  ];
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/**
 * Whether the agent's note still describes the suite: stale once its tasks differ from the ones the agent wrote it
 * about (one added, removed or swapped). An older suite that didn't record them is stale only when the note counts
 * tasks and none of its counts is the number the suite has now ("Eight seed tasks…" after you removed five), so "5
 * tasks: 3 should tasks, 2 should-not tasks" stays fresh. A stale note is shown folded, never as the suite's description.
 */
export function summaryState(suite: Pick<EvalSuite, 'summary' | 'summaryTasks'> & { tasks: Pick<EvalTask, 'id'>[] }): 'fresh' | 'stale' {
  if (suite.summaryTasks) {
    const now = suite.tasks.map((t) => t.id);
    const then = new Set(suite.summaryTasks);
    return now.length === then.size && now.every((id) => then.has(id)) ? 'fresh' : 'stale';
  }
  const re = new RegExp(`\\b(\\d+|${NUMBER_WORDS.join('|')})\\s+(?:(?!of\\b)[\\w-]+\\s+){0,2}tasks?\\b`, 'gi');
  const counts = [...suite.summary.matchAll(re)].map((m) => {
    const word = (m[1] ?? '').toLowerCase();
    return /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS.indexOf(word);
  });
  return counts.length && !counts.includes(suite.tasks.length) ? 'stale' : 'fresh';
}

/** The test repositories trials run on, in a line: they come with Skiller and are copied fresh for each trial. */
export function fixtureLine(tasks: Pick<EvalTask, 'fixture'>[]): string {
  const names = [...new Set(tasks.map((t) => t.fixture.repo))];
  if (!names.length) return '';
  return names.length === 1
    ? `Trials run on ${names[0]}, copied fresh each time.`
    : `Trials run on ${names.join(', ')}, copied fresh each time.`;
}

/**
 * The test repository in two plain lines, where tasks are drafted and read: what it is, and why trials run there and
 * not on your own code. Before a draft lands the repository has no name yet.
 */
export function testRepoLines(tasks: Pick<EvalTask, 'fixture'>[]): [string, string] {
  const names = [...new Set(tasks.map((t) => t.fixture.repo))];
  return [
    names.length > 1 ? 'Small test repos with hidden tests.' : 'A small test repo with hidden tests.',
    'Each trial gets a fresh copy; your code is never touched.',
  ];
}

/**
 * Who drafts, by name. T3 Code runs an agent rather than being one: "Claude Code via T3 Code" when its model says
 * which, else "T3 Code's agent". An ACP agent is its own name.
 */
export function agentName(agent: Pick<StudioView['agent'], 'label' | 'model'>): string {
  if (agent.label !== 'T3 Code') return agent.label;
  const m = (agent.model ?? '').toLowerCase();
  const runner = /claude|opus|sonnet|haiku/.test(m) ? 'Claude Code' : /gpt|codex|^o\d/.test(m) ? 'Codex' : null;
  return runner ? `${runner} via T3 Code` : 'T3 Code\'s agent';
}

/** `log`: the step whose live log is the agent's own thread (T3 Code), linked beside it. */
export type Milestone = { label: string; state: 'done' | 'now' | 'next'; log?: boolean };

/**
 * What the drafting agent has done so far, only from what Skiller can see: the session started, the files it read
 * (an ACP agent reports its tools; T3 Code shows them in its own thread), its summary, then the tasks and rubric (the
 * suite block, which takes the longest), then the suite received. The summary is done once the agent has answered in
 * words or started the suite block; the suite block is being written until Skiller has parsed it.
 */
export function draftMilestones(agent: Pick<StudioView['agent'], 'entries' | 'live' | 'label' | 'status'>, received: boolean): Milestone[] {
  const steps = agent.entries.filter((e) => e.role === 'tool').length;
  const answered = agent.entries.some((e) => e.role === 'assistant' && e.text.trim());
  const live = agent.live?.reply ?? '';
  const writing = received || answered || Boolean(live.trim());
  const summarised = received || answered || /```skiller-suite/.test(live);
  const t3 = agent.label === 'T3 Code';
  const all: { label: string; done: boolean; log?: boolean }[] = [
    { label: 'Agent started', done: true },
    t3 ? { label: 'Reading your skills and drafting', done: writing, log: true }
      : { label: `Reading the skills and the test repository${steps ? ` · ${steps} step${steps === 1 ? '' : 's'}` : ''}`, done: writing },
    { label: 'Writing its summary', done: summarised },
    { label: 'Writing the tasks and rubric', done: received },
    { label: 'Suite received', done: received },
  ];
  const now = all.findIndex((s) => !s.done);
  // Waiting on you is said once, in the line above these steps, and the question once, on the left.
  return all.map((s, i) => ({ label: s.label, state: s.done ? 'done' : i === now ? 'now' : 'next', ...(s.log ? { log: true } : {}) }));
}


/** The approve dialog's rubric in a phrase: "6 criteria, 3 required". */
export function rubricCount(rubric: { required: boolean }[]): string {
  if (!rubric.length) return 'none: only code checks grade this suite';
  const required = rubric.filter((c) => c.required).length;
  return `${rubric.length} criteri${rubric.length === 1 ? 'on' : 'a'}${required ? `, ${required} required` : ''}`;
}

/** What Test draft does, said where its button is. */
export const TEST_DRAFT_HELP = 'Test draft: runs each reference fix and one trial, to see cost and time. Optional.';

/** A list of skill names kept short: the first few, then how many more. */
export function namesLine(names: string[], keep = 6): string {
  return names.length <= keep + 1 ? names.join(', ') : `${names.slice(0, keep).join(', ')} and ${names.length - keep} more`;
}

/** How many tasks have no reference fix, said once above the tasks instead of on each card; null when every task has one. */
export function noReferenceLine(tasks: Pick<EvalTask, 'reference'>[]): string | null {
  const none = tasks.filter((t) => !t.reference).length;
  if (none === 0) return null;
  return none === tasks.length ? 'no reference fixes' : `${none} without a reference fix`;
}

/**
 * Test draft's reference results grouped, so a line isn't repeated per task: the ones that pass, the ones that fail
 * (with why), and how many had none to check.
 */
export function refGroups(refs: { task: string; status: 'ok' | 'failed' | 'untested'; detail: string }[]): { ok: string[]; failed: { task: string; detail: string }[]; none: number } {
  return {
    ok: refs.filter((r) => r.status === 'ok').map((r) => r.task),
    failed: refs.filter((r) => r.status === 'failed').map((r) => ({ task: r.task, detail: r.detail })),
    none: refs.filter((r) => r.status === 'untested').length,
  };
}



type ToolEntry = { role: 'user' | 'assistant' | 'tool'; kind?: string | null; outcome?: string | null; failed?: boolean; ask?: string | null };

/**
 * The drafting conversation with runs of quiet tool calls (three or more in a row that weren't refused, failed or a
 * question) folded into one line, "Read 8 files", so the agent's words and questions stand out.
 */
type Folded<E> = { one: E; at: number } | { run: E[]; at: number; label: string };
export function foldToolRuns<E extends ToolEntry>(entries: readonly E[]): Folded<E>[] {
  const quiet = (e: E | undefined) => e !== undefined && e.role === 'tool' && !e.failed && !e.ask && e.outcome !== 'denied' && e.outcome !== 'declined';
  const out: Folded<E>[] = [];
  entries.forEach((e, i) => {
    const last = out.at(-1);
    if (quiet(e) && last && 'run' in last && last.at + last.run.length === i) { last.run.push(e); return; }
    out.push(quiet(e) ? { run: [e], at: i, label: '' } : { one: e, at: i });
  });
  // A run of fewer than three stays as it is; a longer one folds under one line.
  return out.flatMap((g): Folded<E>[] => {
    if (!('run' in g)) return [g];
    if (g.run.length < 3) return g.run.map((one, k) => ({ one, at: g.at + k }));
    const kinds = new Set(g.run.map((e) => e.kind ?? 'tool'));
    return [{ ...g, label: kinds.size === 1 && kinds.has('read') ? `Read ${g.run.length} files` : `${g.run.length} tool calls` }];
  });
}
