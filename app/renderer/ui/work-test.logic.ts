// "Does it do the job?" (WorkTest.tsx): the words a work test shows, from its view. Pure.
import type { TranscriptEntry } from '../../../src/engine/agent/backend.ts';
import type { WorkTask, WorkTaskInput, WorkTestResult, WorkTestView } from '../../../src/engine/types.ts';

export const WORK_NAME = 'Does it do the job?';

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** The Run button: what it approves and the cap it runs under. "Run 3 tasks · ≤ $3". */
export const runLabel = (cap: WorkTestView['cap']): string => `Run ${plural(cap.tasks, 'task')} · ≤ ${usd(cap.usd)}`;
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

/** Fix it on a result: a run with the skill, tasks not all done, and the skill not changed since (else run it again first). */
export const fixOffered = (r: Pick<WorkTestResult, 'mode' | 'done' | 'of' | 'edited'>): boolean => r.mode === 'with' && !r.edited && r.of > 0 && r.done < r.of;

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
