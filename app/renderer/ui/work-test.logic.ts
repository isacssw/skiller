// "Does it do the job?" (WorkTest.tsx): the words a work test shows, from its view. Pure.
import type { TranscriptEntry } from '../../../src/engine/agent/backend.ts';
import type { CodeCheck } from '../../../src/engine/model.ts';
import type { TaskWhy, WorkTask, WorkTaskInput, WorkTestResult, WorkTestView } from '../../../src/engine/types.ts';

export const WORK_NAME = 'Does it do the job?';

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** The Run button: what it approves and the cap it runs under. "Run 3 tasks · ≤ $3". */
export const runLabel = (cap: WorkTestView['cap']): string => `Run ${plural(cap.tasks, 'task')} · ≤ ${usd(cap.usd)}`;
/** The run without the skill: what it does and what it may cost, before you start it. "Compare without the skill · ≤ $3". */
export const compareLabel = (cap: WorkTestView['cap']): string => `Compare without the skill · ≤ ${usd(cap.usd)}`;
/** The cap in full, beside the button. */
export const capLine = (cap: WorkTestView['cap']): string => `≤ ${cap.minutesEach} min each · stops at ${usd(cap.usd)} of agent spend`;

/** "2/3 done". */
export const doneLine = (r: Pick<WorkTestResult, 'done' | 'of'>): string => `${r.done}/${r.of} done`;

/**
 * Against the last run it compares with (the result page's rule): "vs last run ▲ +1", "vs last run = same"; a new
 * baseline with what changed ("agent changed: new baseline"); null for a first run.
 */
export function vsLine(r: Pick<WorkTestResult, 'vsLast' | 'newBaseline'>): { text: string; tone: 'up' | 'down' | 'same' } | null {
  if (r.newBaseline) return { text: `${r.newBaseline}: new baseline`, tone: 'same' };
  if (!r.vsLast) return null;
  const d = r.vsLast.delta;
  return d > 0 ? { text: `vs last run ▲ +${d}`, tone: 'up' } : d < 0 ? { text: `vs last run ▼ −${-d}`, tone: 'down' } : { text: 'vs last run = same', tone: 'same' };
}

export const modeWord = (mode: WorkTestResult['mode']): string => (mode === 'with' ? 'With the skill' : 'Without the skill');

/** A running result's progress: "1 of 3 tasks". */
export const progressLine = (r: Pick<WorkTestResult, 'tasks'>): string => {
  const finished = r.tasks.filter((t) => t.outcome !== 'queued' && t.outcome !== 'running' && t.outcome !== 'not-run').length;
  return `${finished} of ${plural(r.tasks.length, 'task')}`;
};

/** One task's mark: ✓ done, ✗ not done, ! errored, – not run, … going. */
export const taskMark = (outcome: WorkTestResult['tasks'][number]['outcome']): { glyph: string; tone: 'right' | 'wrong' | 'quiet' } =>
  outcome === 'pass' ? { glyph: '✓', tone: 'right' } : outcome === 'fail' ? { glyph: '✗', tone: 'wrong' } : outcome === 'errored' ? { glyph: '!', tone: 'wrong' } : outcome === 'running' || outcome === 'queued' ? { glyph: '…', tone: 'quiet' } : { glyph: '–', tone: 'quiet' };

/** Fix it on a result: a run with the skill, a task that failed (errors and tries never run give nothing to fix), and the skill not changed since. */
export const fixOffered = (r: Pick<WorkTestResult, 'mode' | 'done' | 'of' | 'edited' | 'tasks'>): boolean =>
  r.mode === 'with' && !r.edited && r.done < r.of && r.tasks.some((t) => t.outcome === 'fail');

/** Where a task runs, in words. */
export const whereLine = (t: Pick<WorkTask, 'repo' | 'checks'>): string => (t.repo === null ? 'An empty folder · the judge decides' : `On ${t.repo} · its tests run too`);

/** The tasks as Save sends them. */
export const taskInputs = (tasks: WorkTask[]): WorkTaskInput[] => tasks.map(({ id, title, prompt, doneWhen, repo }) => ({ id, title, prompt, doneWhen, repo }));

/** Edited by hand and not saved: Run waits for Save. */
export const isDirty = (saved: WorkTask[], edited: WorkTask[]): boolean =>
  saved.length !== edited.length || saved.some((t, i) => { const e = edited[i]; return !e || e.title !== t.title || e.prompt !== t.prompt || e.doneWhen !== t.doneWhen; });

/** Why Run is off, in a few words, or null when it can start. */
export function runOff(view: WorkTestView, dirty: boolean): string | null {
  if (view.blocked) return view.blocked;
  if (view.state === 'running') return 'A run is going.';
  if (view.state === 'drafting') return 'The agent is still on the tasks.';
  if (dirty) return 'Save your edits first.';
  if (!view.digest || view.tasks.length === 0) return 'No tasks yet.';
  return null;
}

/** The drafting chat as a person reads it: their requests and the agent's words, without Skiller's briefs and blocks. */
export function chatLines(entries: Pick<TranscriptEntry, 'role' | 'text'>[]): { who: 'you' | 'agent'; text: string }[] {
  return entries.flatMap((e): { who: 'you' | 'agent'; text: string }[] => {
    if (e.role === 'user') {
      const asked = /^Request:\s*(.+)$/m.exec(e.text)?.[1]?.trim();
      if (asked) return [{ who: 'you', text: asked }];
      return /^\[skiller:work-draft\]/.test(e.text.trim()) ? [{ who: 'you', text: 'Draft three tasks.' }] : [];
    }
    if (e.role !== 'assistant') return [];
    const text = e.text.replace(/```[\s\S]*?(```|$)/g, '').trim();
    return text ? [{ who: 'agent', text }] : [];
  });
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

/** Why a task failed, in one line: the failed check and what it saw, the try's reason, or its lowest grade. */
export function taskWhyLine(why: TaskWhy | null): string | null {
  if (!why) return null;
  if (why.kind === 'check') return checkFailedLine(why.check, why.detail);
  if (why.kind === 'reason') return why.text;
  return `Lowest grade ${why.score}/4: ${why.criterion}`;
}
