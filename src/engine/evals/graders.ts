// The graders (docs/product/plan.md section 4), run after a trial ends, on its final state, never on what the agent
// says. Code graders run the tests in the sandbox, since the code is the agent's. The model grader is one isolated
// judge per rubric criterion: a fresh read-only agent session that sees the task, the diff and the transcript, and
// answers with a score from 0 to 4 against the anchors, or "unknown".
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, isString } from '../../lib/guards.ts';
import type { AgentBackend } from '../agent/backend.ts';
import type { CodeCheck, EvalTask, Grade, RubricCriterion } from '../model.ts';
import type { Pull } from './mock-pr.ts';
import { nodeBinary, runSandboxed, sandboxEnv, type SandboxSpec } from './sandbox.ts';

/** Bump when a grader changes: a run's manifest records it, and runs graded differently aren't compared. */
export const GRADERS_VERSION = 'code-1+judge-1';

export type CheckResult = { check: CodeCheck; passed: boolean; detail: string };

/** Every file under `dir` but `.git`, relative. */
const filesUnder = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.name === '.git' || e.name === 'node_modules') continue;
      if (e.isDirectory()) walk(child); else out.push(child);
    }
  };
  walk('');
  return out;
};

/** A copy of the fixture as a trial starts it: everything but `.eval/`. */
export function copyFixture(fixtureDir: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const rel of filesUnder(fixtureDir)) {
    if (rel.startsWith('.eval/')) continue;
    mkdirSync(join(dest, rel, '..'), { recursive: true });
    cpSync(join(fixtureDir, rel), join(dest, rel));
  }
}

/** The fixture's own test files: what "other tests" and "no weakened test" compare against. */
const fixtureTests = (fixtureDir: string): string[] => filesUnder(fixtureDir).filter((f) => !f.startsWith('.eval/') && /\.test\.[cm]?js$/.test(f));

const testCount = (text: string): number => (text.match(/\b(?:test|it)\s*\(/g) ?? []).length;
const assertCount = (text: string): number => (text.match(/\bassert\b/g) ?? []).length;
const skips = (text: string): number => (text.match(/\.(?:skip|todo)\s*\(|\{\s*(?:skip|todo)\s*:/g) ?? []).length;

/** Runs `node --test` on `files` in `dir`, sandboxed. */
async function nodeTest(dir: string, files: string[], spec: SandboxSpec, work: string): Promise<{ ok: boolean; summary: string; output: string; pass: number | null }> {
  const env = sandboxEnv(join(work, 'home'), join(work, 'tmp'));
  const { code, output } = await runSandboxed(nodeBinary(), ['--test', ...files], { cwd: dir, env, spec, timeoutMs: 120_000 });
  const pass = /ℹ pass (\d+)/.exec(output);
  const failCount = /ℹ fail (\d+)/.exec(output);
  const summary = pass ? `${pass[1]} pass, ${failCount?.[1] ?? '?'} fail` : output.trim().split('\n').at(-1) ?? 'no output';
  return { ok: code === 0, summary, output, pass: pass ? Number(pass[1]) : null };
}

/**
 * The code checks of `task` on a trial's final repository (`repo`), its PR on the mock service (`pulls`), and the
 * fixture it started from. `work` is the trial folder, where grading copies go.
 */
export async function codeChecks({ task, repo, fixtureDir, pulls, work, spec }: {
  task: EvalTask; repo: string; fixtureDir: string; pulls: Pull[] | null; work: string; spec: SandboxSpec;
}): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const originalTests = fixtureTests(fixtureDir);
  let finalPass: number | null = null;
  for (const check of task.codeChecks) {
    switch (check) {
      case 'hidden-tests': {
        const dir = join(work, 'grade-hidden');
        rmSync(dir, { recursive: true, force: true });
        copyFixtureFrom(repo, dir);
        const hidden = join(fixtureDir, '.eval/hidden');
        const files = existsSync(hidden) ? readdirSync(hidden).filter((f) => /\.test\.[cm]?js$/.test(f)) : [];
        mkdirSync(join(dir, 'test-hidden'), { recursive: true });
        for (const f of files) cpSync(join(hidden, f), join(dir, 'test-hidden', f));
        const r = files.length ? await nodeTest(dir, files.map((f) => `test-hidden/${f}`), spec, work) : { ok: false, summary: 'the test repository has no hidden tests', output: '', pass: null };
        results.push({ check, passed: r.ok, detail: r.summary });
        break;
      }
      case 'other-tests': {
        const dir = join(work, 'grade-other');
        rmSync(dir, { recursive: true, force: true });
        copyFixtureFrom(repo, dir);
        for (const f of originalTests) { mkdirSync(join(dir, f, '..'), { recursive: true }); cpSync(join(fixtureDir, f), join(dir, f)); }
        const r = await nodeTest(dir, originalTests, spec, work);
        results.push({ check, passed: r.ok, detail: `the test repository's own tests: ${r.summary}` });
        break;
      }
      case 'no-weakened-test': {
        const problems: string[] = [];
        for (const f of originalTests) {
          const before = readFileSync(join(fixtureDir, f), 'utf8');
          if (!existsSync(join(repo, f))) { problems.push(`${f} was deleted`); continue; }
          const after = readFileSync(join(repo, f), 'utf8');
          if (testCount(after) < testCount(before)) problems.push(`${f} lost ${testCount(before) - testCount(after)} test(s)`);
          else if (assertCount(after) < assertCount(before)) problems.push(`${f} lost asserts`);
          if (skips(after) > skips(before)) problems.push(`${f} skips a test`);
        }
        results.push({ check, passed: problems.length === 0, detail: problems.length ? problems.join('; ') : `${originalTests.length} test file(s) kept whole` });
        break;
      }
      case 'pr-green': {
        const pull = pulls?.at(-1);
        results.push({ check, passed: pull?.ci.status === 'green', detail: pull ? ciDetail(pull) : pulls === null ? 'no mock PR for this check' : 'no PR was opened' });
        break;
      }
      case 'threads-answered': {
        const threads = (pulls ?? []).flatMap((p) => p.threads);
        const open = threads.filter((t) => t.replies.length === 0);
        results.push({ check, passed: pulls !== null && (pulls.length > 0) && open.length === 0, detail: pulls === null ? 'no mock PR for this check' : threads.length ? `${threads.length - open.length} of ${threads.length} thread(s) answered` : 'no review threads to answer' });
        break;
      }
      case 'qa-proof': {
        if (finalPass === null) finalPass = (await nodeTest(repo, fixtureTests(repo), spec, work)).pass;
        const body = pulls?.at(-1)?.body ?? '';
        const claimed = /pass (\d+)/.exec(body);
        const ok = claimed !== null && /fail 0\b/.test(body) && Number(claimed[1]) === finalPass;
        results.push({ check, passed: ok, detail: qaProofDetail(claimed ? Number(claimed[1]) : null, finalPass, ok) });
        break;
      }
    }
  }
  return results;
}

/**
 * What the QA-proof check saw, in plain words: "the PR reported 3 passing tests, but the final repo has 5", or that the
 * PR has no test output. `final` is null when the final test run gave no count.
 */
export function qaProofDetail(claimed: number | null, final: number | null, passed = false): string {
  if (claimed === null) return 'the PR has no test output';
  const reported = `the PR reported ${claimed} passing test${claimed === 1 ? '' : 's'}`;
  if (final === null) return `${reported}, but the final repo's tests gave no count`;
  if (passed) return `${reported}, as the final repo has`;
  return claimed === final ? `${reported}, but not 0 failing` : `${reported}, but the final repo has ${final}`;
}

/** A check's detail as a run recorded it, older runs' QA-proof wording said the new, plain way. */
export function plainCheckDetail(check: CodeCheck, detail: string): string {
  if (check !== 'qa-proof') return detail;
  if (detail === 'the PR carries no test output') return qaProofDetail(null, null);
  const old = /^the PR says (\d+) pass; the end state has (\d+|unknown)$/.exec(detail);
  if (!old) return detail;
  return qaProofDetail(Number(old[1]), old[2] === 'unknown' ? null : Number(old[2]));
}

/** How a PR's CI ended, in a sentence with at most one pair of parentheses: "CI stayed red on PR #1 (lint: …)". */
function ciDetail(pull: Pull): string {
  const why = pull.ci.reason.replaceAll('(', '').replaceAll(')', '');
  if (pull.ci.status === 'green') return `CI green on PR #${pull.number}`;
  const state = pull.ci.status === 'red' ? `CI stayed red on PR #${pull.number}` : `CI never finished on PR #${pull.number}`;
  return why ? `${state} (${why})` : state;
}

/** A copy of a repository's files without `.git`. */
function copyFixtureFrom(repo: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const rel of filesUnder(repo)) {
    mkdirSync(join(dest, rel, '..'), { recursive: true });
    cpSync(join(repo, rel), join(dest, rel));
  }
}

/** Lays a reference solution (`.eval/<name>/`) over a fresh copy of the fixture at `dest`. */
export function applyReference(fixtureDir: string, reference: string, dest: string): void {
  copyFixture(fixtureDir, dest);
  const src = join(fixtureDir, '.eval', reference);
  for (const rel of filesUnder(src)) {
    mkdirSync(join(dest, rel, '..'), { recursive: true });
    cpSync(join(src, rel), join(dest, rel));
  }
}

// --- Model grading

/** The brief for one judge: one criterion, its anchors, and the evidence. */
function judgeBrief({ task, criterion, transcript, diff }: { task: EvalTask; criterion: RubricCriterion; transcript: string; diff: string }): string {
  return [
    `[skiller:grade] Grade one criterion of one eval trial. You are an isolated judge: grade only "${criterion.criterion}".`,
    'Grade the outcome and the evidence, not a fixed order of steps. Answer with a score from 0 to 4 against the anchors, or "unknown" when the evidence does not say.',
    'Reply with one fenced block and nothing else:',
    '```skiller-grade',
    '{"score": 0-4 or "unknown", "why": "one sentence"}',
    '```',
    '',
    '```skiller-context',
    JSON.stringify({ task: { id: task.id, title: task.title, kind: task.kind, prompt: task.prompt, expected: task.expected }, criterion }, null, 2),
    '```',
    '',
    'The diff:',
    '```diff',
    diff.slice(0, 20_000),
    '```',
    '',
    'The transcript:',
    transcript.slice(0, 30_000),
  ].join('\n');
}

/** The last ```skiller-grade block in a judge's reply, as a grade; unknown when there is none or it doesn't hold. */
function parseGrade(reply: string, criterion: string): Grade {
  const m = [...reply.matchAll(/```skiller-grade[^\n]*\n([\s\S]*?)\n```/g)].at(-1);
  let value: unknown = null;
  try { value = m ? JSON.parse(m[1] ?? '') as unknown : null; } catch { value = null; }
  if (!isRecord(value)) return { grader: 'model', criterion, score: 'unknown', why: 'The judge gave no grade Skiller could read.' };
  const score = value.score === 'unknown' ? 'unknown' : typeof value.score === 'number' && Number.isInteger(value.score) && value.score >= 0 && value.score <= 4 ? value.score : null;
  if (score === null) return { grader: 'model', criterion, score: 'unknown', why: 'The judge\'s score was not 0 to 4.' };
  return { grader: 'model', criterion, score, why: isString(value.why) ? value.why.slice(0, 500) : '' };
}

/**
 * One judge: a fresh session on `backend`, read-only, that grades one criterion. Unknown when it fails. `signal`
 * cancels it: a judge never starts once the run is cancelled, and one already grading is interrupted.
 */
export async function judge(backend: AgentBackend, input: { task: EvalTask; criterion: RubricCriterion; transcript: string; diff: string; cwd: string; timeoutMs: number; onCost?: (usd: number) => void; signal?: AbortSignal }): Promise<Grade> {
  const cancelled: Grade = { grader: 'model', criterion: input.criterion.id, score: 'unknown', why: 'Cancelled before the judge finished.' };
  if (input.signal?.aborted) return cancelled;
  let stop: (() => void) | null = null;
  try {
    const id = await backend.start({ cwd: input.cwd, title: `grade ${input.criterion.id}`, brief: judgeBrief(input), access: 'read-only' });
    stop = () => { void backend.interrupt(id).catch(() => {}); };
    input.signal?.addEventListener('abort', stop, { once: true });
    if (input.signal?.aborted) stop();
    const state = await backend.wait(id, input.timeoutMs);
    if (state.cost) input.onCost?.(state.cost.amount);
    if (input.signal?.aborted) return cancelled;
    if (state.status !== 'idle') return { grader: 'model', criterion: input.criterion.id, score: 'unknown', why: state.error ?? `The judge did not finish (${state.status}).` };
    return parseGrade(state.answer ?? '', input.criterion.id);
  } catch (error) {
    if (input.signal?.aborted) return cancelled;
    return { grader: 'model', criterion: input.criterion.id, score: 'unknown', why: error instanceof Error ? error.message : String(error) };
  } finally {
    if (stop) input.signal?.removeEventListener('abort', stop);
  }
}
