// Eval suites (docs/product/plan.md sections 2 and 3d): reading an agent's draft out of its reply, the digest an
// approval binds, versions, and where suites live: `<home>/.skiller/evals/suites/<id>/v<N>.json`.
//
// The agent writes its draft as JSON in a ```skiller-suite fenced block. Skiller checks every field, fills what the
// agent may not decide (status, approval, the fixture's hash, origin) and refuses a draft that doesn't hold, naming
// the field. Nothing the agent writes can approve a suite: status and approval are never read from it.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hashFolder } from '../../core/hash.ts';
import { isNumber, isRecord, isString, readJsonOrNull } from '../../lib/guards.ts';
import type { CodeCheck, EvalSuite, EvalTask, RubricCriterion, SuiteContent } from '../model.ts';
import { skillerDir, writeJsonAtomic } from '../store.ts';

/** Every code check, in the order a person reads them. */
export const CODE_CHECKS: readonly CodeCheck[] = ['hidden-tests', 'other-tests', 'no-weakened-test', 'pr-green', 'threads-answered', 'qa-proof'];
/** ACP tool kinds a suite's tool policy can allow. */
const TOOL_KINDS = ['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'other'] as const;

export class DraftError extends Error {}

const evalsDir = (home: string): string => join(skillerDir(home), 'evals');
const suitesDir = (home: string): string => join(evalsDir(home), 'suites');
export const suiteDir = (home: string, id: string): string => join(suitesDir(home), id);
const versionPath = (home: string, id: string, version: number): string => join(suiteDir(home, id), `v${version}.json`);

/** A suite id: lowercase words and hyphens. */
export const isSuiteId = (v: unknown): v is string => isString(v) && /^[a-z0-9][a-z0-9-]{0,60}$/.test(v);
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'suite';

/** The suite id for a target: the workflow's name, or `skill-<name>`. */
export const suiteIdFor = (target: { kind: 'skill' | 'workflow'; title: string }): string => (target.kind === 'workflow' ? slug(target.title) : `skill-${slug(target.title)}`);

// --- Digest

/** JSON with keys sorted, so the same content always hashes the same. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
};

/** The content a suite's digest covers: everything that decides what a run does and how it is graded. */
const contentOf = (s: SuiteContent): SuiteContent => ({
  target: s.target, tasks: s.tasks, rubric: s.rubric, graders: s.graders, trialsPerTask: s.trialsPerTask, limits: s.limits, passPolicy: s.passPolicy,
  // Only a work test has a judge: a deep check's content, and so its digest, stay as they were.
  ...(s.judge ? { judge: s.judge } : {}),
});

export const suiteDigest = (s: SuiteContent): string => createHash('sha256').update(canonical(contentOf(s))).digest('hex');

// --- Checking a draft

type Path = string;
const fail = (path: Path, what: string): never => { throw new DraftError(`${path} ${what}`); };
const str = (v: unknown, path: Path, max = 4000): string => (isString(v) && v.trim() ? (v.trim().length <= max ? v.trim() : fail(path, `is ${v.trim().length} characters; keep it to ${max}`)) : fail(path, 'must be text'));
const int = (v: unknown, path: Path, min: number, max: number): number => (isNumber(v) && Number.isInteger(v) && v >= min && v <= max ? v : fail(path, `must be a whole number from ${min} to ${max}`));
const num = (v: unknown, path: Path, min: number, max: number): number => (isNumber(v) && v >= min && v <= max ? v : fail(path, `must be a number from ${min} to ${max}`));
const list = (v: unknown, path: Path): unknown[] => (Array.isArray(v) ? v : fail(path, 'must be a list'));
const obj = (v: unknown, path: Path): Record<string, unknown> => (isRecord(v) ? v : fail(path, 'must be an object'));

/** The reference folders a fixture has: the folders under its `.eval/` other than `hidden`. */
function referencesIn(fixtureDir: string): string[] {
  try {
    return readdirSync(join(fixtureDir, '.eval'), { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'hidden').map((e) => e.name);
  } catch { return []; }
}

export type DraftContext = {
  target: SuiteContent['target'];
  /** The fixture repositories a task may name: name → folder. */
  fixtures: Record<string, string>;
};

/** A work test's task that needs no repository: it runs in an empty folder and the judge alone says whether it's done. */
export const NO_REPO = 'none';
const NO_REPO_FIXTURE = { repo: NO_REPO, commit: '', reset: 'An empty folder.' } as const;

/** `judged`: the suite has a done-when judge, so a task may run in an empty folder with no code check. */
function checkTask(v: unknown, i: number, ctx: DraftContext, judged: boolean): EvalTask {
  const p = `tasks[${i}]`;
  const t = obj(v, p);
  const id = str(t.id, `${p}.id`, 60);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) fail(`${p}.id`, 'must be lowercase words joined by hyphens');
  const kind = t.kind === 'should' || t.kind === 'should-not' ? t.kind : fail(`${p}.kind`, 'must be "should" or "should-not"');
  const fixture = obj(t.fixture, `${p}.fixture`);
  const repo = str(fixture.repo, `${p}.fixture.repo`, 100);
  const none = judged && repo === NO_REPO;
  const dir = none ? null : ctx.fixtures[repo] ?? fail(`${p}.fixture.repo`, `must be one of Skiller's fixtures: ${Object.keys(ctx.fixtures).join(', ')}`);
  const pr = isRecord(t.pr) ? t.pr : {};
  const checks = list(t.codeChecks, `${p}.codeChecks`).map((c, j) => (CODE_CHECKS.find((k) => k === c) ?? fail(`${p}.codeChecks[${j}]`, `must be one of ${CODE_CHECKS.join(', ')}`)));
  if (!checks.length && !judged) fail(`${p}.codeChecks`, 'must name at least one check');
  if (checks.length && none) fail(`${p}.codeChecks`, 'must be empty for a task with no repository');
  const reference = t.reference === null || t.reference === undefined ? null : str(t.reference, `${p}.reference`, 100);
  if (reference !== null && (dir === null || !referencesIn(dir).includes(reference))) fail(`${p}.reference`, `must be null or the name (not the path) of a folder in the fixture's .eval/: ${dir ? referencesIn(dir).map((r) => `"${r}"`).join(', ') || 'none' : 'none'}`);
  const expected = isString(t.expected) ? t.expected.trim() : '';
  if (judged && !expected) fail(`${p}.expected`, 'must say when the task is done');
  return {
    id,
    title: str(t.title, `${p}.title`, 200),
    prompt: str(t.prompt, `${p}.prompt`),
    expected,
    fixture: dir === null ? { ...NO_REPO_FIXTURE } : { repo, commit: hashFolder(dir).hash, reset: isString(fixture.reset) && fixture.reset.trim() ? fixture.reset.trim() : 'Fresh copy, git init, a local bare remote.' },
    kind,
    class: t.class === 'regression' ? 'regression' : 'capability',
    pr: {
      ciFailures: pr.ciFailures === undefined ? 0 : int(pr.ciFailures, `${p}.pr.ciFailures`, 0, 5),
      reviewComments: pr.reviewComments === undefined ? [] : list(pr.reviewComments, `${p}.pr.reviewComments`).map((c, j) => str(c, `${p}.pr.reviewComments[${j}]`, 1000)),
    },
    codeChecks: [...new Set(checks)],
    reference,
    origin: t.origin === 'from-failure' ? 'from-failure' : 'drafted',
    validated: t.validated === true,
  };
}

function checkCriterion(v: unknown, i: number): RubricCriterion {
  const p = `rubric[${i}]`;
  const c = obj(v, p);
  const id = str(c.id, `${p}.id`, 60);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) fail(`${p}.id`, 'must be lowercase words joined by hyphens');
  const anchors = list(c.anchors, `${p}.anchors`).map((a, j) => str(a, `${p}.anchors[${j}]`, 400));
  if (anchors.length !== 5) fail(`${p}.anchors`, 'must have five anchors, for scores 0 to 4');
  return { id, criterion: str(c.criterion, `${p}.criterion`, 1000), weight: num(c.weight, `${p}.weight`, 0, 100), required: c.required === true, anchors };
}

/** Checks a suite's content (from an agent's draft or an edit) and fills what Skiller decides. Throws a DraftError naming the field. */
export function checkContent(value: unknown, ctx: DraftContext): SuiteContent {
  const v = obj(value, 'the suite');
  const judged = v.judge === 'done-when';
  const tasks = list(v.tasks, 'tasks').map((t, i) => checkTask(t, i, ctx, judged));
  if (!tasks.length) fail('tasks', 'must have at least one task');
  const ids = new Set<string>();
  for (const t of tasks) { if (ids.has(t.id)) fail('tasks', `has two tasks named ${t.id}`); ids.add(t.id); }
  const rubric = list(v.rubric ?? [], 'rubric').map(checkCriterion);
  const rubricIds = new Set(rubric.map((c) => c.id));
  if (rubricIds.size !== rubric.length) fail('rubric', 'has two criteria with one id');
  const limits = obj(v.limits, 'limits');
  const tools = list(limits.tools, 'limits.tools').map((t, j) => (TOOL_KINDS.find((k) => k === t) ?? fail(`limits.tools[${j}]`, `must be one of ${TOOL_KINDS.join(', ')}`)));
  const policy = obj(v.passPolicy, 'passPolicy');
  return {
    target: ctx.target,
    tasks,
    rubric,
    graders: rubric.length ? ['code', 'model'] : ['code'],
    trialsPerTask: int(v.trialsPerTask ?? 1, 'trialsPerTask', 1, 10),
    limits: { minutes: num(limits.minutes, 'limits.minutes', 1, 240), spendUsd: num(limits.spendUsd, 'limits.spendUsd', 0, 1000), tools: [...new Set(tools)] },
    passPolicy: { completionAtLeast: num(policy.completionAtLeast, 'passPolicy.completionAtLeast', 0, 1) },
    ...(judged ? { judge: 'done-when' as const } : {}),
  };
}

/** The last ```skiller-suite block in an agent's reply, checked. Throws a DraftError when there is none or it doesn't hold. */
export function parseDraft(reply: string, ctx: DraftContext): { content: SuiteContent; summary: string } {
  const blocks = [...reply.matchAll(/```skiller-suite[^\n]*\n([\s\S]*?)\n```/g)];
  const last = blocks.at(-1);
  if (!last) throw new DraftError('The agent\'s reply has no ```skiller-suite block.');
  let value: unknown;
  try { value = JSON.parse(last[1] ?? ''); } catch (error) { throw new DraftError(`The agent's suite isn't valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  const summary = isRecord(value) && isString(value.summary) ? value.summary.trim().slice(0, 1000) : reply.slice(0, last.index).trim().slice(0, 1000);
  return { content: checkContent(value, ctx), summary };
}

// --- Storage

type Stored = Omit<EvalSuite, 'digest'>;

const isStored = (v: unknown): v is Stored =>
  isRecord(v) && isSuiteId(v.id) && isNumber(v.version) && (v.status === 'draft' || v.status === 'approved' || v.status === 'retired')
  && Array.isArray(v.tasks) && Array.isArray(v.rubric) && isRecord(v.target) && isRecord(v.limits) && isRecord(v.passPolicy);

const withDigest = (s: Stored): EvalSuite => ({ ...s, digest: suiteDigest(s) });

export function readSuite(home: string, id: string, version: number): EvalSuite | null {
  if (!isSuiteId(id) || !Number.isInteger(version)) return null;
  const s = readJsonOrNull(versionPath(home, id, version), isStored);
  return s && s.id === id && s.version === version ? withDigest(s) : null;
}

export function suiteVersions(home: string, id: string): number[] {
  if (!isSuiteId(id) || !existsSync(suiteDir(home, id))) return [];
  return readdirSync(suiteDir(home, id)).flatMap((f) => { const m = /^v(\d+)\.json$/.exec(f); return m ? [Number(m[1])] : []; }).sort((a, b) => a - b);
}

export const latestSuite = (home: string, id: string): EvalSuite | null => {
  const last = suiteVersions(home, id).at(-1);
  return last === undefined ? null : readSuite(home, id, last);
};

/** Every suite's folder, a draft still being written (no version yet) included. */
export const suiteFolders = (home: string): string[] => {
  try { return readdirSync(suitesDir(home)).filter(isSuiteId).sort(); } catch { return []; }
};

export const suiteIds = (home: string): string[] => {
  try { return readdirSync(suitesDir(home)).filter(isSuiteId).filter((id) => suiteVersions(home, id).length > 0).sort(); } catch { return []; }
};

export function writeSuite(home: string, suite: EvalSuite | Stored): EvalSuite {
  const { digest: _digest, ...stored } = { digest: '', ...suite };
  writeJsonAtomic(versionPath(home, stored.id, stored.version), stored);
  return withDigest(stored);
}

/**
 * Saves new content for a suite. A draft is changed in place; an approved version stays as it was and the content
 * becomes a new draft version after the latest, which needs approval again.
 */
export function saveContent(home: string, base: EvalSuite, content: SuiteContent, extra: { summary?: string; draftedBy?: EvalSuite['draftedBy']; now: string }): EvalSuite {
  if (base.status === 'draft') {
    return writeSuite(home, { ...base, ...contentOf(content), ...(extra.summary !== undefined ? { summary: extra.summary, summaryTasks: content.tasks.map((t) => t.id) } : {}), ...(extra.draftedBy ? { draftedBy: extra.draftedBy } : {}) });
  }
  const next = (suiteVersions(home, base.id).at(-1) ?? base.version) + 1;
  return writeSuite(home, {
    ...contentOf(content), id: base.id, version: next, parent: base.version, status: 'draft', approval: null, createdAt: extra.now,
    draftedBy: extra.draftedBy ?? base.draftedBy, summary: extra.summary ?? base.summary,
    ...(extra.summary !== undefined ? { summaryTasks: content.tasks.map((t) => t.id) } : base.summaryTasks ? { summaryTasks: base.summaryTasks } : {}),
  });
}

/** Why a suite can't run, or null when it can: it must be approved, and its content must still have the approved digest. */
export function runRefusal(suite: EvalSuite): string | null {
  if (suite.status !== 'approved' || !suite.approval) return `${suite.id} v${suite.version} isn't approved. Approve it before a run.`;
  if (suite.approval.digest !== suite.digest) {
    return `${suite.id} v${suite.version} changed after approval. Approve it again before a run.`;
  }
  return null;
}

// --- Text for the v1 → v2 diff

/**
 * The tools a trial's agent may use, as things a person grants: "read files, edit files, search and run commands".
 * Think and other are no permission anyone grants, so they are left out; null when nothing is left. The renderer's
 * `toolsWords` (app/renderer/screens/evals/evals.logic.ts) says the same.
 */
export function toolWords(tools: readonly string[]): string | null {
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

const pct = (n: number): string => `${Math.round(n * 100)}%`;

/** A suite as lines a person can compare. */
export function suiteLines(s: SuiteContent): string[] {
  return [
    `Target: ${s.target.kind} ${s.target.title}`,
    ...Object.entries(s.target.revisions).map(([name, rev]) => `  ${name} at ${rev.slice(0, 12)}`),
    ...s.tasks.flatMap((t) => [
      `Task ${t.id} [${t.kind}, ${t.class}]: ${t.title}`,
      `  prompt: ${t.prompt}`,
      ...(t.expected ? [`  expected: ${t.expected}`] : []),
      `  fixture: ${t.fixture.repo} at ${t.fixture.commit.slice(0, 12)}`,
      `  mock PR: ${t.pr.ciFailures} red CI run${t.pr.ciFailures === 1 ? '' : 's'} first${t.pr.reviewComments.length ? `; review: ${t.pr.reviewComments.map((c) => `"${c}"`).join(', ')}` : ''}`,
      `  checks: ${t.codeChecks.join(', ')}`,
      `  reference: ${t.reference ?? 'none'}`,
    ]),
    ...s.rubric.map((c) => `Rubric ${c.id} (weight ${c.weight}${c.required ? ', required' : ''}): ${c.criterion}`),
    `Trials per task: ${s.trialsPerTask}`,
    `Limits: ${s.limits.minutes} min, $${s.limits.spendUsd}${toolWords(s.limits.tools) ? `, the agent can ${toolWords(s.limits.tools)}` : ''}`,
    `Pass policy: completion at least ${pct(s.passPolicy.completionAtLeast)}`,
  ];
}
