// Level 2, "Does it do the job?" (the work test): three tasks in plain words, each with "done when …", run on your
// agent with the skill installed (or, one click more, without it). A work test is an eval suite with a done-when
// judge (`judge: 'done-when'`): the same versions, approval digest and runs as a deep check, without the expert
// controls. Defaults live here, in code: one trial a task, the cap, the tools, the pass bar.
//
// A task that names a repository (a fixture) keeps its deterministic code checks: its hidden tests, its own tests,
// no weakened test. A task with no repository runs in an empty folder and the judge alone says whether it's done.
// Pure: no disk beyond reading the fixtures' READMEs, no agent.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, isString } from '../../lib/guards.ts';
import type { CodeCheck, RubricCriterion, SuiteContent } from '../model.ts';
import type { WorkTaskInput } from '../types.ts';
import { checkContent, DraftError, NO_REPO, type DraftContext } from './suite.ts';

/** How many tasks the agent drafts. */
export const WORK_TASKS = 3;
/** Most tasks a work test may have after edits. */
const MAX_TASKS = 6;
/** The cap on Run: dollars of agent spend per task, minutes per task. Run stops at it; it is shown on the button. */
const USD_PER_TASK = 1;
const MINUTES_EACH = 10;
const TOOLS = ['read', 'edit', 'execute', 'search', 'think', 'fetch'];
/** A work test passes when at least this share of its tasks is done: 2 of 3. */
const PASS_AT = 2 / 3;
/** The checks a task on a repository keeps: they read the final repository, never what the agent says. */
const REPO_CHECKS: CodeCheck[] = ['hidden-tests', 'other-tests', 'no-weakened-test'];

/**
 * After a try: whether the run stops at its spend limit, and the note it then carries. A work test stops once its
 * spend reaches the limit (the judge counts towards it); a deep check once it goes past. The note says so only when
 * tries were left to run: a run that finished every try was not stopped by anything.
 */
export function spendStop({ spendUsd, limitUsd, doneWhen, left }: { spendUsd: number | null; limitUsd: number; doneWhen: boolean; left: number }): { stop: boolean; note: string | null } {
  const reached = spendUsd !== null && (doneWhen ? spendUsd >= limitUsd : spendUsd > limitUsd);
  if (!reached || left <= 0) return { stop: false, note: null };
  return { stop: true, note: `Stopped at the spend limit of $${limitUsd}: ${left} ${left === 1 ? 'try' : 'tries'} not run.` };
}

/** A judge's score at or above this (of 4) means done. */
export const DONE_AT = 3;
/** The criterion the done-when judge grades: the task's own "done when". */
export const doneWhenCriterion = (doneWhen: string): RubricCriterion => ({
  id: 'done-when',
  criterion: `Done when: ${doneWhen}`,
  weight: 1,
  required: true,
  anchors: ['Not done, or not attempted', 'Started, far from done', 'Partly done', 'Done', 'Done, and done well'],
});

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'task';

const text = (v: unknown, what: string, max: number): string => {
  if (!isString(v) || !v.trim()) throw new DraftError(`${what} is empty. Write it, or remove the task.`);
  if (v.trim().length > max) throw new DraftError(`${what} is ${v.trim().length} characters; keep it to ${max}.`);
  return v.trim();
};

/** Reads tasks from the agent or the app: 1 to 6, each with a title, a prompt and "done when", on a known repository or none. */
export function readWorkTasks(value: unknown, fixtures: Record<string, string>): WorkTaskInput[] {
  if (!Array.isArray(value)) throw new DraftError('tasks must be a list.');
  if (value.length === 0 || value.length > MAX_TASKS) throw new DraftError(`A work test has 1 to ${MAX_TASKS} tasks.`);
  return value.map((v, i): WorkTaskInput => {
    if (!isRecord(v)) throw new DraftError(`Task ${i + 1} must be an object.`);
    const repo = v.repo === null || v.repo === undefined || v.repo === '' || v.repo === NO_REPO ? null : isString(v.repo) ? v.repo : '';
    if (repo !== null && !fixtures[repo]) throw new DraftError(`Task ${i + 1}'s repository must be none or one of Skiller's: ${Object.keys(fixtures).join(', ') || 'none here'}.`);
    return {
      ...(isString(v.id) && v.id ? { id: v.id } : {}),
      title: text(v.title, `Task ${i + 1}'s title`, 200),
      prompt: text(v.prompt, `Task ${i + 1}'s prompt`, 4000),
      doneWhen: text(v.doneWhen ?? v.expected, `Task ${i + 1}'s "done when"`, 1000),
      repo,
    };
  });
}

/**
 * A work test's content from its tasks. A task kept from `base` (same id, same repository) keeps its checks and
 * fixture; a new one gets the defaults. A base that is already a work test gets its cap from the new task count;
 * a deep check edited here keeps its own limits, rubric and trials.
 */
export function workContent(tasks: WorkTaskInput[], ctx: DraftContext, base: SuiteContent | null): SuiteContent {
  const taken = new Set<string>();
  const raw = tasks.map((t) => {
    const kept = t.id ? base?.tasks.find((x) => x.id === t.id) : undefined;
    const repo = t.repo ?? NO_REPO;
    let id = kept?.id ?? slug(t.title);
    for (let n = 2; taken.has(id); n++) id = `${slug(t.title)}-${n}`;
    taken.add(id);
    if (kept && kept.fixture.repo === repo) return { ...kept, id, title: t.title, prompt: t.prompt, expected: t.doneWhen, fixture: { repo, reset: kept.fixture.reset } };
    return {
      id, title: t.title, kind: 'should', class: 'capability', prompt: t.prompt, expected: t.doneWhen,
      fixture: { repo }, pr: { ciFailures: 0, reviewComments: [] }, codeChecks: t.repo === null ? [] : REPO_CHECKS, reference: null, origin: 'drafted', validated: false,
    };
  });
  const own = base === null || base.judge === 'done-when';
  const trialsPerTask = own ? 1 : base.trialsPerTask;
  return checkContent({
    tasks: raw,
    rubric: own ? [] : base.rubric,
    trialsPerTask,
    limits: own ? { minutes: MINUTES_EACH, spendUsd: USD_PER_TASK * tasks.length * trialsPerTask, tools: TOOLS } : base.limits,
    passPolicy: own ? { completionAtLeast: PASS_AT } : base.passPolicy,
    judge: 'done-when',
  }, { ...ctx, target: base?.target ?? ctx.target });
}

/** The cap a work test of `tasks` tasks runs under before it has any. */
export const defaultCap = (tasks = WORK_TASKS): { usd: number; minutesEach: number } => ({ usd: USD_PER_TASK * tasks, minutesEach: MINUTES_EACH });

/** The last ```skiller-work block in an agent's reply, as a work test's content. Throws a DraftError saying why not. */
export function parseWorkDraft(reply: string, ctx: DraftContext, base: SuiteContent | null): { content: SuiteContent; summary: string } {
  const last = [...reply.matchAll(/```skiller-work[^\n]*\n([\s\S]*?)\n```/g)].at(-1);
  if (!last) throw new DraftError('The agent\'s reply has no ```skiller-work block.');
  let value: unknown;
  try { value = JSON.parse(last[1] ?? ''); } catch (error) { throw new DraftError(`The agent's tasks aren't valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  if (!isRecord(value)) throw new DraftError('The agent\'s block must be an object with tasks.');
  const summary = isString(value.summary) ? value.summary.trim().slice(0, 1000) : reply.slice(0, last.index).trim().slice(0, 1000);
  return { content: workContent(readWorkTasks(value.tasks, ctx.fixtures), ctx, base), summary };
}

/** What a fixture is, for the drafting agent: its README's first paragraph after the title. */
const aboutRepo = (dir: string): string => {
  try {
    return readFileSync(join(dir, 'README.md'), 'utf8').split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && !p.startsWith('#')).slice(0, 2).join(' ').slice(0, 400);
  } catch { return ''; }
};

/** The brief for drafting a work test: three tasks a person would give their agent, where the skill should help. */
export function workDraftBrief(input: { skill: string; description: string; files: string[]; fixtures: Record<string, string> }): string {
  const repos = Object.entries(input.fixtures).map(([name, dir]) => ({ name, about: aboutRepo(dir), files: `fixtures/${name}/` }));
  return [
    `[skiller:work-draft] Write ${WORK_TASKS} tasks that test whether the skill "${input.skill}" does its job.`,
    '',
    `Read its files under target/${input.skill}/. You work read-only.`,
    `Each task is real work a person would hand their agent where "${input.skill}" should help: in their words, one to three sentences, never naming the skill. Make the three different from each other and true to what the skill says it is for. Its description: ${input.description.slice(0, 600)}`,
    'For each task, "doneWhen": one plain sentence a judge can check from the agent\'s answer and the files it left, such as "The plan names the riskiest step and a way to test it".',
    `"repo": null, and the task runs in an empty folder. Only for a task that fixes a bug in one of these repositories, its name, and Skiller also runs that repository's hidden tests: ${repos.map((r) => `${r.name} (${r.about || 'no description'})`).join('; ') || 'none'}.`,
    '',
    'Answer with one line saying what you drafted, then one block:',
    '```skiller-work',
    '{"summary": "...", "tasks": [{"title": "...", "prompt": "...", "doneWhen": "...", "repo": null}]}',
    '```',
    '',
    '```skiller-context',
    JSON.stringify({ skill: input.skill, description: input.description, files: input.files.map((f) => `target/${input.skill}/${f}`), repos: repos.map((r) => r.name), tasks: WORK_TASKS }),
    '```',
  ].join('\n');
}

/** The brief for changing a work test's tasks as the person asks in the chat. */
export function workReviseBrief(tasks: WorkTaskInput[], message: string): string {
  return [
    '[skiller:work-revise] Change these tasks as the person asks below. Keep the rest as they are. Answer with what you changed, then every task in one block.',
    '',
    '```skiller-work',
    JSON.stringify({ tasks }, null, 2),
    '```',
    `Request: ${message}`,
  ].join('\n');
}
