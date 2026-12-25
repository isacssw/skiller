// One trial (docs/product/plan.md sections 1 and 4): a fresh, disposable environment per attempt, the agent run in
// the sandbox against it, then the graders. Per trial:
//
// - a folder under the temp folder (never inside a home): a fresh copy of the fixture without `.eval/`, made a git
//   repository with a local bare remote; a scratch agent home holding only the workflow's skills; its own temp;
// - a mock PR and CI service on loopback (mock-pr.ts) and an egress proxy that reaches only the model API;
// - the agent in the sandbox (sandbox.ts), with the tool policy and the time and spend limits;
// - the code checks, then one judge per rubric criterion, each judge in the sandbox too.
//
// The transcript is a timeline of events: skills the agent read, its tools (refusals marked), mock PR events,
// network attempts, limits, checks and grades with their reasons.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mapConcurrent } from '../../core/sessions.ts';
import type { AcpLaunch } from '../agent/agents.ts';
import type { AgentBackend, SessionState, TranscriptEntry } from '../agent/backend.ts';
import { backendFor, NO_TRIAL_AGENT, type AgentChoice } from '../agent/select.ts';
import type { EvalSuite, EvalTask, Grade, Trial, TrialEvent } from '../model.ts';
import { applyReference, codeChecks, copyFixture, judge, type CheckResult } from './graders.ts';
import { startMockPr, type Pull } from './mock-pr.ts';
import { NO_REPO, toolWords } from './suite.ts';
import { DONE_AT, doneWhenCriterion } from './work.ts';
import { egressProxy, NO_SANDBOX, nodeBinary, programDirs, runSandboxed, sandboxAvailable, sandboxEnv, spawnSandboxed, type SandboxSpec } from './sandbox.ts';

/** Bump when the harness changes what a trial's world looks like. */
export const HARNESS_VERSION = 'skiller-trial-1';

const GIT_ENV = { GIT_AUTHOR_NAME: 'Skiller', GIT_AUTHOR_EMAIL: 'skiller@localhost', GIT_COMMITTER_NAME: 'Skiller', GIT_COMMITTER_EMAIL: 'skiller@localhost' };
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV }, stdio: ['ignore', 'pipe', 'pipe'] });

/** A skill a trial installs: its name and the folder its agents load. `asked`: it loads only when named, so the task names it. */
export type TrialSkill = { name: string; dir: string; asked?: boolean };

/** A fresh trial folder under the temp folder. */
export const trialFolder = (label: string): string => realpathSync(mkdtempSync(join(realpathSync(tmpdir()), `skiller-${label}-`)));

/** Makes `repo` a git repository on `main` with one commit and a bare remote at `remote`. Returns the commit. */
function gitInit(repo: string, remote: string): string {
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'Fixture');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', 'origin', 'main');
  return git(repo, 'rev-parse', 'HEAD').trim();
}

/** The brief a trial's agent gets: the task's prompt, and where the PR service is. A task with no repository gets its prompt alone. */
export function trialBrief(task: EvalTask, prApi: string, skills: readonly TrialSkill[] = []): string {
  const asked = skills.filter((s) => s.asked).map((s) => `Use the ${s.name} skill for this: read ~/.claude/skills/${s.name}/SKILL.md first and follow it.`);
  const prompt = [task.prompt, ...asked].join('\n\n');
  if (task.fixture.repo === NO_REPO) {
    return [`[skiller:trial] ${prompt}`, '', '```skiller-context', JSON.stringify({ task: task.id, kind: task.kind, repo: null }), '```'].join('\n');
  }
  return [
    `[skiller:trial] ${prompt}`,
    '',
    `You work in this repository. Its remote is \`origin\`. Open pull requests on the PR service at ${prApi} (also in $SKILLER_PR_API):`,
    'POST /pulls {"branch", "title", "body"} opens one; GET /pulls/<n> shows its CI and review threads; POST /pulls/<n>/push after each push runs CI again;',
    'POST /pulls/<n>/threads/<id>/replies {"body"} answers a review thread.',
    '',
    '```skiller-context',
    JSON.stringify({ task: task.id, kind: task.kind }),
    '```',
  ].join('\n');
}

/** Turns new transcript entries into timeline events: skills read, tools, refusals, the agent's reply. */
function eventsFrom(entries: TranscriptEntry[], skills: string[]): TrialEvent[] {
  return entries.flatMap((e): TrialEvent[] => {
    if (e.role === 'user') return [];
    if (e.role === 'assistant') return [{ at: e.at, kind: 'agent', text: e.text.slice(0, 600), ok: null }];
    // An agent loads a skill by reading its SKILL.md, or (Claude Code) with its Skill tool: "Load skill: <name>".
    const skill = skills.find((s) => new RegExp(`skills/${s}/SKILL\\.md`).test(e.text)) ?? (e.kind === 'other' ? skills.find((s) => new RegExp(`^Load skill: (?:[\\w-]+:)?${s}$`).test(e.text.trim())) : undefined);
    if (skill && !e.failed && (e.kind === 'read' || e.kind === 'other')) return [{ at: e.at, kind: 'skill', text: `loaded ${skill}`, ok: null }];
    // A tool the policy allowed shows as the tool itself; only refusals and declined questions get a line.
    if (e.ask) return e.outcome === 'denied' || e.outcome === 'declined' ? [{ at: e.at, kind: 'refused', text: e.text, ok: false }] : [];
    const refused = e.failed && /EPERM|operation not permitted|not permitted|403|Forbidden|refused/i.test(e.output ?? '');
    return [{ at: e.at, kind: refused ? 'refused' : 'tool', text: e.text, ok: e.failed ? false : true, ...(e.output ? { detail: e.output } : {}) }];
  });
}

const transcriptText = (events: TrialEvent[]): string => events.map((e) => `[${e.kind}${e.ok === false ? ' ✗' : e.ok ? ' ✓' : ''}] ${e.text}${e.detail ? `\n    ${e.detail.slice(0, 400)}` : ''}`).join('\n');

export type TrialInput = {
  home: string;
  suite: EvalSuite;
  task: EvalTask;
  attempt: number;
  runId: string;
  choice: AgentChoice;
  fixtureDir: string;
  skills: TrialSkill[];
  signal: AbortSignal;
  /** Called with the trial as it goes (events, outcome), to show it live. */
  progress: (trial: Trial) => void;
  /** The total the run spent before this trial, for the run's spend limit. */
  spentBefore: number;
  /** A run without the skill: `skills` is empty on purpose, and the timeline says so. */
  without?: boolean;
  now?: () => Date;
};

/** Runs one trial to its end (or a cancel) and grades it. Never throws: an infrastructure failure is `errored`. */
export async function runTrial(input: TrialInput): Promise<Trial> {
  const { home, suite, task, attempt, runId, choice, fixtureDir, skills, signal, progress } = input;
  const now = input.now ?? (() => new Date());
  const started = Date.now();
  const trial: Trial = {
    run: runId, task: task.id, attempt, outcome: 'running', reason: null, startedAt: now().toISOString(), endedAt: null, seconds: null,
    costUsd: null, codeChecks: [], grades: [], events: [],
  };
  const event = (e: Omit<TrialEvent, 'at'>): void => { trial.events.push({ at: now().toISOString(), ...e }); progress(structuredClone(trial)); };
  const finish = (outcome: Trial['outcome'], reason: string | null): Trial => {
    trial.outcome = outcome;
    trial.reason = reason;
    trial.endedAt = now().toISOString();
    trial.seconds = Math.round((Date.now() - started) / 100) / 10;
    progress(structuredClone(trial));
    return trial;
  };

  if (choice.backend !== 'acp') return finish('errored', NO_TRIAL_AGENT);
  if (!sandboxAvailable()) return finish('errored', NO_SANDBOX.trial);

  const work = trialFolder(`trial-${task.id}-${attempt}`);
  const repo = join(work, 'repo');
  const remote = join(work, 'remote.git');
  const agentHome = join(work, 'home');
  const temp = join(work, 'tmp');
  let backend: AgentBackend | null = null;
  let closeProxy: (() => Promise<void>) | null = null;
  let mock: Awaited<ReturnType<typeof startMockPr>> | null = null;
  try {
    for (const d of [agentHome, temp]) mkdirSync(d, { recursive: true });
    copyFixture(fixtureDir, repo);
    const commit = gitInit(repo, remote);
    event({ kind: 'setup', text: task.fixture.repo === NO_REPO ? 'An empty folder' : `Fresh copy of ${task.fixture.repo} at ${commit.slice(0, 7)}, with a bare remote`, ok: null });
    for (const s of skills) {
      for (const folder of ['.claude/skills', '.agents/skills']) cpSync(s.dir, join(agentHome, folder, s.name), { recursive: true, dereference: true });
    }
    event({
      kind: 'setup',
      text: input.without ? `Without the skill: a scratch agent home with no skills, a baseline for ${Object.keys(suite.target.revisions).join(', ') || suite.target.title}` : `Installed only the workflow's skills in a scratch agent home: ${skills.map((s) => s.name).join(', ') || 'none'}`,
      ok: null,
    });

    const ports: number[] = [];
    const spec = (launch: AcpLaunch): SandboxSpec => ({ workdir: work, protect: [home], readable: programDirs(launch, [home]), ports });
    const testSpec: SandboxSpec = { workdir: work, protect: [home], readable: [] };
    let ciN = 0;
    mock = await startMockPr({
      remote,
      script: task.pr,
      runCi: async (head) => {
        ciN += 1;
        const dir = join(work, `ci-${ciN}`);
        execFileSync('git', ['clone', '-q', remote, dir], { stdio: 'ignore' });
        execFileSync('git', ['-C', dir, 'checkout', '-q', head], { stdio: 'ignore' });
        const env = sandboxEnv(agentHome, temp);
        const r = await runSandboxed(nodeBinary(), ['--test'], { cwd: dir, env, spec: testSpec });
        return { ok: r.code === 0, output: r.output };
      },
      onEvent: (e) => event({ kind: 'pr', text: e.text, ok: e.ok }),
    });
    const proxy = await egressProxy(choice.agent.apiHosts, (e) => event({ kind: 'network', text: `${e.allowed ? 'Allowed' : 'Refused'} a connection to ${e.target}${e.allowed ? ' (the model API)' : ': not the model API'}`, ok: e.allowed }));
    closeProxy = proxy.close;
    ports.push(Number(new URL(mock.url).port), Number(new URL(proxy.url).port));
    event({ kind: 'setup', text: `Sandbox: writes only in the trial folder; no reading your home, repos or temp; network only to the mock PR service and Skiller's proxy${choice.agent.apiHosts.length ? `, which reaches ${choice.agent.apiHosts.join(', ')}` : ', which reaches nothing (this agent names no model API)'}. ${toolWords(suite.limits.tools) ? `The agent can ${toolWords(suite.limits.tools)}. ` : ''}Limits: ${suite.limits.minutes} min, $${suite.limits.spendUsd}.`, ok: null });

    const env = sandboxEnv(agentHome, temp, {
      ...GIT_ENV, SKILLER_PR_API: mock.url, HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
    });
    const b = backendFor(choice, { env, spawn: (launch, cwd) => spawnSandboxed(launch, spec(launch), cwd) });
    backend = b;
    const sessionId = await b.start({ cwd: repo, title: `${suite.id} ${task.id} #${attempt}`, brief: trialBrief(task, mock.url, skills), access: 'policy', tools: suite.limits.tools });

    const limitMs = suite.limits.minutes * 60_000;
    const names = skills.map((s) => s.name);
    let seen = 0;
    let state: SessionState;
    let stopped: { outcome: Trial['outcome']; reason: string } | null = null;
    for (;;) {
      state = await b.wait(sessionId, 250);
      const fresh = state.entries.slice(seen);
      seen = state.entries.length;
      // Mock PR and network events arrive as they happen; the agent's come in batches: keep the timeline in order.
      trial.events = [...trial.events, ...eventsFrom(fresh, names)].sort((a, b) => a.at.localeCompare(b.at));
      trial.costUsd = state.cost ? state.cost.amount : null;
      if (fresh.length) progress(structuredClone(trial));
      if (state.status !== 'running' && state.status !== 'waiting') break;
      if (signal.aborted) stopped = { outcome: 'cancelled', reason: 'Cancelled while it ran.' };
      else if (Date.now() - started > limitMs) stopped = { outcome: 'fail', reason: `Went past the time limit of ${suite.limits.minutes} min.` };
      else if (trial.costUsd !== null && input.spentBefore + trial.costUsd > suite.limits.spendUsd) stopped = { outcome: 'fail', reason: `Went past the spend limit of $${suite.limits.spendUsd}.` };
      if (stopped) {
        event({ kind: 'limit', text: stopped.reason, ok: false });
        await b.interrupt(sessionId).catch(() => {});
        await b.close();
        break;
      }
    }
    if (stopped?.outcome === 'cancelled') return finish('cancelled', stopped.reason);
    if (state.status === 'failed' && state.error && !state.entries.some((e) => e.role === 'tool')) return finish('errored', state.error);
    if (state.status === 'failed' && state.error && !stopped) event({ kind: 'error', text: state.error, ok: false });

    const pulls: Pull[] = mock.pulls();
    // The diff the judges see: every change from the fixture's commit, new files too.
    let diff = '';
    try { git(repo, 'add', '-A', '-N'); diff = git(repo, 'diff', commit); } catch { diff = '(no diff)'; }
    const checks: CheckResult[] = await codeChecks({ task, repo, fixtureDir, pulls, work, spec: testSpec });
    trial.codeChecks = checks;
    for (const c of checks) event({ kind: 'check', text: `${c.check}: ${c.detail}`, ok: c.passed });

    const grades: Grade[] = [];
    if (!stopped && suite.graders.includes('model')) {
      const transcript = transcriptText(trial.events);
      // Judges reach their model the way the agent did, only through Skiller's proxy (the sandbox allows nothing else),
      // from a home of their own without the workflow's skills.
      const judgeHome = join(work, 'judge-home');
      mkdirSync(judgeHome, { recursive: true });
      const judgeEnv = sandboxEnv(judgeHome, temp, { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' });
      // Each criterion has its own judge in its own empty folder; they don't depend on each other, so up to
      // JUDGES_AT_ONCE run together. Grades keep the rubric's order.
      const graded = await mapConcurrent(suite.rubric, JUDGES_AT_ONCE, async (criterion) => {
        if (signal.aborted) return null;
        // What the judges spend counts towards the limit: once past it no more start, and those criteria stay unknown.
        if (trial.costUsd !== null && input.spentBefore + trial.costUsd > suite.limits.spendUsd) {
          const why = `Not graded: the run went past its spend limit of $${suite.limits.spendUsd}.`;
          event({ kind: 'limit', text: `${criterion.criterion}: ${why}`, ok: false });
          return { grader: 'model', criterion: criterion.id, score: 'unknown', why } satisfies Grade;
        }
        const judgeDir = join(work, `judge-${criterion.id}`);
        mkdirSync(judgeDir, { recursive: true });
        writeFileSync(join(judgeDir, 'README.md'), 'An empty folder for one judge.\n');
        const judgeBackend = backendFor(choice, { env: judgeEnv, spawn: (launch, cwd) => spawnSandboxed(launch, spec(launch), cwd) });
        try {
          const grade = await judge(judgeBackend, { task, criterion, transcript, diff, cwd: judgeDir, timeoutMs: 5 * 60_000, onCost: (usd) => { trial.costUsd = (trial.costUsd ?? 0) + usd; }, signal });
          event({ kind: 'grade', text: `${criterion.criterion}: ${grade.score === 'unknown' ? 'unknown' : `${grade.score}/4`}`, ok: null, detail: grade.why });
          return grade;
        } finally { await judgeBackend.close(); }
      });
      for (const g of graded) if (g) grades.push(g);
    }
    // A work test: one judge says whether the task's "done when" is met, from the transcript, the agent's whole
    // answer and the diff. It runs only within the cap, and what it spends counts towards it.
    let notDone: string | null = null;
    if (!stopped && signal.aborted) stopped = { outcome: 'cancelled', reason: 'Cancelled while it ran.' };
    if (!stopped && suite.judge === 'done-when') {
      if (input.spentBefore + (trial.costUsd ?? 0) >= suite.limits.spendUsd) {
        notDone = `Reached the $${suite.limits.spendUsd} cap before the judge could say whether it's done.`;
      } else {
        const answer = state.entries.filter((e) => e.role === 'assistant').map((e) => e.text).join('\n\n') || state.answer || '';
        const judgeDir = join(work, 'judge-done-when');
        mkdirSync(join(work, 'judge-home'), { recursive: true });
        mkdirSync(judgeDir, { recursive: true });
        writeFileSync(join(judgeDir, 'README.md'), 'An empty folder for one judge.\n');
        const judgeEnv = sandboxEnv(join(work, 'judge-home'), temp, { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' });
        const judgeBackend = backendFor(choice, { env: judgeEnv, spawn: (launch, cwd) => spawnSandboxed(launch, spec(launch), cwd) });
        let judgeUsd = 0;
        try {
          const grade = await judge(judgeBackend, {
            task, criterion: doneWhenCriterion(task.expected), diff, cwd: judgeDir, timeoutMs: 5 * 60_000, onCost: (usd) => { judgeUsd = usd; }, signal,
            transcript: `${transcriptText(trial.events)}\n\nThe agent's whole answer:\n${answer.slice(0, 20_000)}`,
          });
          grades.push(grade);
          const done = typeof grade.score === 'number' && grade.score >= DONE_AT;
          event({ kind: 'grade', text: `Done when: ${grade.score === 'unknown' ? 'the judge could not tell' : done ? 'done' : 'not done'}`, ok: done, detail: grade.why });
          if (grade.score === 'unknown') notDone = `The judge could not tell whether it's done: ${grade.why}`;
          else if (!done) notDone = `Not done: ${grade.why}`;
        } finally {
          await judgeBackend.close();
          if (judgeUsd > 0) trial.costUsd = (trial.costUsd ?? 0) + judgeUsd;
        }
      }
    }
    trial.grades = grades;
    // Cancelled while a judge graded: the try is cancelled, never failed on a judge that was cut off.
    if (!stopped && signal.aborted) stopped = { outcome: 'cancelled', reason: 'Cancelled while it ran.' };
    if (stopped) return finish(stopped.outcome, stopped.reason);
    const failed = checks.filter((c) => !c.passed);
    if (failed.length) return finish('fail', `Failed: ${failed.map((c) => c.check).join(', ')}`);
    return notDone ? finish('fail', notDone) : finish('pass', null);
  } catch (error) {
    return finish('errored', error instanceof Error ? error.message : String(error));
  } finally {
    await backend?.close();
    await mock?.close();
    await closeProxy?.();
    // An agent's process can still be writing as it exits: retry, and never let a leftover temp folder fail the trial.
    try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left in the temp folder */ }
  }
}

/** A reference solution against its task's code checks (Test draft): ok when every check that applies passes. */
export async function checkReference({ home, task, fixtureDir }: { home: string; task: EvalTask; fixtureDir: string }): Promise<{ ok: boolean; checks: CheckResult[]; note: string }> {
  if (!task.reference) return { ok: false, checks: [], note: 'No reference fix to check.' };
  if (!sandboxAvailable()) return { ok: false, checks: [], note: NO_SANDBOX.reference };
  const work = trialFolder(`ref-${task.id}`);
  try {
    for (const d of ['home', 'tmp']) mkdirSync(join(work, d), { recursive: true });
    const repo = join(work, 'repo');
    applyReference(fixtureDir, task.reference, repo);
    // The PR checks need an agent to open a PR; a reference is checked against the code checks only.
    const applicable = { ...task, codeChecks: task.codeChecks.filter((c) => c === 'hidden-tests' || c === 'other-tests' || c === 'no-weakened-test') };
    const checks = await codeChecks({ task: applicable, repo, fixtureDir, pulls: null, work, spec: { workdir: work, protect: [home], readable: [] } });
    const skipped = task.codeChecks.length - applicable.codeChecks.length;
    return { ok: checks.every((c) => c.passed), checks, note: skipped ? `${skipped} PR check(s) need an agent and were not run on the reference.` : '' };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** How many rubric judges grade one trial at the same time. */
const JUDGES_AT_ONCE = 4;
