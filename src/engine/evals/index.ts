// Evals behind SkillerApi (docs/product/plan.md section 3d): Eval Studio's drafting conversation, Test draft,
// approval bound to a digest, runs in the sandbox with their trials, cancel, and runs a restart cut off.
//
// Where things live, under `<home>/.skiller/evals/`:
//   suites/<id>/v<N>.json         a suite version (evals/suite.ts)
//   suites/<id>/v<N>.test.json    the last Test draft of that version, with the digest it tested
//   suites/<id>/conversation.json the drafting conversation, kept after the agent's session ends
//   runs/<id>/manifest.json       written once when the run is created, never changed
//   runs/<id>/state.json          status, counts, spend, the process running it
//   runs/<id>/trials/<task>--<n>.json  each trial: outcome, checks, grades, its timeline
//   runs/<id>/reviews.json        Agree / Disagree notes on model grades, beside the trials (which never change)
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { launchFor } from '../agent/agents.ts';
import { userInfo } from 'node:os';
import { join, relative, sep } from 'node:path';
import type { ScanResult, Skill } from '../../core/types.ts';
import { parseWorkflow } from '../../core/workflow.ts';
import { isNumber, isRecord, isString, readJsonOrNull } from '../../lib/guards.ts';
import { writeAgentSettings } from '../agent/agents.ts';
import type { AgentBackend, Answers, TranscriptEntry } from '../agent/backend.ts';
import { agentSettingsView, backendFor, chooseAgent, chooseTrialAgent, NO_TRIAL_AGENT, type AgentChoice } from '../agent/select.ts';
import { endTurn, expectTurn, newTurnWatch, noteState, replyDue, retryRead, stateSignature, type TurnWatch } from '../agent/turn.ts';
import type { CodeCheck, EvalSuite, EvalTask, GradeReview, Run, RunManifest, ScorePoint, SuiteContent, Trial } from '../model.ts';
import { isYourCopy, isYours, loadingOf } from '../records.ts';
import { skillerDir, writeJsonAtomic } from '../store.ts';
import { builtId, readBuiltWorkflow } from '../workflows.ts';
import type {
  ApprovalSummary, EvalsSummary, EvalsView, EvalTarget, NeedRow, OverviewWorkflow, RunCompare, RunRow, RunView, ScoreView, SkillEvidence, StudioView, SuiteEvidence, TaskWhy, TestPlanView, TestView,
  Thresholds, ThresholdsView, ThresholdValues, TrialView, WorkTask, WorkTaskInput, WorkTestResult, WorkTestView,
} from '../types.ts';
import { checkThresholds, compareSides, proposedThresholds, runMetrics } from './compare.ts';
import { GRADERS_VERSION, plainCheckDetail } from './graders.ts';
import { egressProxy, NO_SANDBOX, programDirs, SANDBOX_COVERS, SANDBOX_GAPS, SANDBOX_VERSION, sandboxAvailable, sandboxEnv, spawnSandboxed } from './sandbox.ts';
import {
  checkContent, CODE_CHECKS, DraftError, isSuiteId, latestSuite, NO_REPO, parseDraft, readSuite, runRefusal, saveContent, suiteDir, suiteFolders, suiteIdFor, suiteIds,
  suiteDigest, suiteLines, suiteVersions, writeSuite, type DraftContext,
} from './suite.ts';
import { defaultCap, parseWorkDraft, spendStop, readWorkTasks, workContent, workDraftBrief, workReviseBrief, WORK_TASKS } from './work.ts';
import { baselineWhy, combineEvidence, compareWith, criterionScores, scorePoint, seriesMarks, suiteEvidence, taskTallies } from './scores.ts';
import { checkReference, HARNESS_VERSION, runTrial, trialFolder, type TrialSkill } from './trial.ts';
import { HERE, Here } from '../../lib/platform.ts';

/** Tasks done of a run's tasks: a task counts when most of its tries that ran passed (as the result page counts it). */
function taskCount(run: Pick<Run, 'manifest'>, trials: Pick<Trial, 'task' | 'outcome'>[]): { done: number; of: number } {
  const tasks = [...new Set(run.manifest.scheduled.map((x) => x.task))];
  const done = tasks.filter((task) => {
    const ran = trials.filter((t) => t.task === task && (t.outcome === 'pass' || t.outcome === 'fail'));
    return ran.length > 0 && ran.filter((t) => t.outcome === 'pass').length * 2 > ran.length;
  }).length;
  return { done, of: tasks.length };
}

export type EvalsContext = {
  home: string;
  /** Skiller's fixture repositories (`fixtures/` in the checkout and the app). */
  fixturesDir: string;
  scan: () => ScanResult;
  /** Where runs happen: this Mac, or the team server (its own engine runs team evals). */
  runsOn?: 'mac' | 'server';
  now?: () => Date;
  log?: (line: string) => void;
  /** Tests: a stand-in for T3 Code's `t3` command. */
  t3Bin?: string;
};

type Resolved = {
  kind: EvalTarget['kind'];
  id: string;
  title: string;
  skills: TrialSkill[];
  revisions: Record<string, string>;
  /** Files the drafting agent is pointed at: the skill, and where in the skill's folder. */
  files: { skill: string; rel: string }[];
};

type Studio = {
  suiteId: string;
  target: Resolved;
  choice: AgentChoice;
  backend: AgentBackend;
  sessionId: string;
  workdir: string;
  closeProxy: () => Promise<void>;
  /** Assistant replies already turned into drafts. */
  consumed: number;
  timer: ReturnType<typeof setTimeout> | null;
  watching: Promise<void> | null;
  closed: boolean;
  /** Whether the turn sent last has shown yet, so a stale idle from the last one doesn't end the watch. */
  turn: TurnWatch;
  /** Entries written before this session (an earlier session's conversation): kept ahead of this one's. */
  prior: TranscriptEntry[];
  /** What was last written to conversation.json: each entry's length and the status, so a reply still streaming is saved again. */
  saved: string;
  link: string | null;
  /** Drafting a work test: its replies are ```skiller-work blocks. */
  work: boolean;
};

/** The session a drafting conversation belongs to, kept so Skiller finds a T3 thread again after it restarts. */
type SavedSession = { backend: 't3' | 'acp'; id: string; link: string | null; target: EvalTarget; work?: true };

/** Trials a task needs in a complete run, every one passing, to pass reliably (and move to regression). */
const K_RELIABLE = 3;

/** A run's failed trials as the agent asked to fix a skill reads them. */
export type RunFailures = {
  number: number;
  title: string;
  skills: string[];
  trials: { task: string; attempt: number; title: string; prompt: string; expected: string; reason: string | null; failedChecks: string[]; grades: { criterion: string; score: number | 'unknown'; why: string }[] }[];
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** How long ago, short: 12m, 5h, 2d. */
const ago = (date: string, now: Date): string => {
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(date)) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
};

export function createEvals(ctx: EvalsContext) {
  const { home, fixturesDir } = ctx;
  const now = ctx.now ?? (() => new Date());
  const log = ctx.log ?? (() => {});
  const where = ctx.runsOn === 'server' ? 'The team server' : Here;
  const evalsDir = join(skillerDir(home), 'evals');
  const runsDir = join(evalsDir, 'runs');
  const studios = new Map<string, Studio>();
  const opening = new Map<string, Promise<Studio>>();
  const draftErrors = new Map<string, string>();
  const tests = new Map<string, TestView>();
  const active = new Map<string, { controller: AbortController; done: Promise<void> }>();
  let recovered = false;

  // --- Targets and fixtures

  const fixtures = (): Record<string, string> => {
    const out: Record<string, string> = {};
    try {
      for (const e of readdirSync(fixturesDir, { withFileTypes: true })) if (e.isDirectory() && existsSync(join(fixturesDir, e.name, '.eval'))) out[e.name] = join(fixturesDir, e.name);
    } catch { /* no fixtures */ }
    return out;
  };

  const skillCopy = (skill: Skill) => skill.copies.find(isYourCopy) ?? skill.copies[0];

  const resolve = (target: EvalTarget): Resolved => {
    const scan = ctx.scan();
    const bySkill = (name: string): TrialSkill & { hash: string } | null => {
      const skill = scan.skills.find((s) => s.name === name && !s.builtIn) ?? scan.skills.find((s) => s.name === name);
      const copy = skill ? skillCopy(skill) : undefined;
      return skill && copy ? { name, dir: copy.realPath, hash: copy.hash, asked: loadingOf(skill) === 'asked' } : null;
    };
    /** A skill folder's files, as the drafting agent sees them: no hidden ones, at most 50. */
    const filesOf = (s: TrialSkill) => readdirSync(s.dir, { recursive: true, encoding: 'utf8' }).filter((f) => !f.split(sep).some((p) => p.startsWith('.'))).slice(0, 50)
      .filter((f) => { try { return !readdirSync(join(s.dir, f)); } catch { return true; } }).map((rel) => ({ skill: s.name, rel }));
    if (target.kind === 'skill') {
      const s = bySkill(target.id);
      if (!s) throw new Error(`No skill named ${target.id}.`);
      return { kind: 'skill', id: target.id, title: target.id, skills: [{ name: s.name, dir: s.dir, ...(s.asked ? { asked: true } : {}) }], revisions: { [s.name]: s.hash }, files: filesOf(s) };
    }
    const id = builtId(target.id);
    if (id !== null) {
      // A workflow you built: its entry and steps, each one of yours that is still here (a gone step is left out).
      const w = readBuiltWorkflow(home, id);
      if (!w) throw new Error(`No workflow of yours called ${id}.`);
      const yours = (name: string) => scan.skills.find((s) => s.name === name && isYours(s));
      const skills = [w.entry, ...w.steps.map((st) => st.skill)].filter((n) => yours(n)).map(bySkill).filter((s): s is TrialSkill & { hash: string } => s !== null);
      if (skills.length === 0) throw new Error(`None of ${w.title}'s skills is on ${HERE} any more.`);
      return {
        kind: 'workflow', id: target.id, title: w.title, skills: skills.map(({ name, dir }) => ({ name, dir })),
        revisions: Object.fromEntries(skills.map((s) => [s.name, s.hash])), files: skills.flatMap(filesOf),
      };
    }
    const workflow = parseWorkflow(scan, target.id);
    const names = [...new Set([workflow.skill, ...workflow.nodes.filter((n) => n.kind === 'skill' && !n.missing).map((n) => n.label)])];
    const skills = names.map(bySkill).filter((s): s is TrialSkill & { hash: string } => s !== null);
    const files = workflow.nodes.filter((n) => !n.missing).flatMap((n) => {
      const owner = skills.find((s) => n.path.startsWith(`${s.dir}${sep}`));
      return owner ? [{ skill: owner.name, rel: relative(owner.dir, n.path) }] : [];
    });
    return {
      kind: 'workflow', id: target.id, title: workflow.title, skills: skills.map(({ name, dir }) => ({ name, dir })),
      revisions: Object.fromEntries(skills.map((s) => [s.name, s.hash])), files,
    };
  };

  const draftContext = (r: Resolved): DraftContext => ({ target: { kind: r.kind, id: r.id, title: r.title, revisions: r.revisions }, fixtures: fixtures() });
  const contextFor = (suite: EvalSuite): DraftContext => ({ target: suite.target, fixtures: fixtures() });

  // --- The drafting conversation

  const conversationPath = (suiteId: string): string => join(suiteDir(home, suiteId), 'conversation.json');
  const savedConversation = (suiteId: string): { label: string; model: string | null; entries: TranscriptEntry[]; session: SavedSession | null } => {
    const file = readJsonOrNull(conversationPath(suiteId), isRecord);
    const entries = Array.isArray(file?.entries) ? file.entries.filter((e): e is TranscriptEntry => isRecord(e) && isString(e.text) && (e.role === 'user' || e.role === 'assistant' || e.role === 'tool')) : [];
    const label = isString(file?.label) ? file.label : 'the agent';
    const s = isRecord(file?.session) ? file.session : null;
    const kind = s && isRecord(s.target) ? s.target.kind : null;
    const target: EvalTarget | null = s && isRecord(s.target) && (kind === 'skill' || kind === 'workflow') && isString(s.target.id) ? { kind, id: s.target.id } : null;
    let session: SavedSession | null = s && (s.backend === 't3' || s.backend === 'acp') && isString(s.id) && target ? { backend: s.backend, id: s.id, link: isString(s.link) ? s.link : null, target, ...(s.work === true ? { work: true as const } : {}) } : null;
    // Conversations saved before Skiller kept the session: a T3 thread's id is in its run ids (run:thread:<id>:ordinal:N).
    const legacy = /^run:thread:(.+):ordinal:\d+$/.exec(entries.findLast((e) => e.role === 'user')?.runId ?? '');
    if (!session && label === 'T3 Code' && legacy?.[1]) session = { backend: 't3', id: decodeURIComponent(legacy[1]), link: null, target: { kind: 'workflow', id: suiteId } };
    return { label, model: isString(file?.model) ? file.model : null, entries, session };
  };

  /** `tasks`: how many seed tasks the person asked for; null leaves it to the agent, 6 to 8. */
  const draftBrief = (r: Resolved, workdir: string, tasks: number | null): string => {
    const files = r.files.map((f) => `target/${f.skill}/${f.rel}`);
    const fx = Object.keys(fixtures()).map((name) => ({ name, files: readdirSync(join(workdir, 'fixtures', name), { recursive: true, encoding: 'utf8' }).filter((f) => !f.endsWith(sep) && !f.includes('.git')).map((f) => `fixtures/${name}/${f}`) }));
    return [
      `[skiller:draft] Draft an eval suite for the ${r.kind} "${r.title}".`,
      '',
      'Read the files under target/ (its skills and playbooks) and fixtures/ (the repositories a task can run on; each has hidden tests and reference solutions under .eval/). You work read-only: every tool that writes is refused. You draft; a person reviews, tests and approves.',
      `Draft ${tasks === null ? '6 to 8 seed tasks' : `exactly ${tasks} seed task${tasks === 1 ? '' : 's'} (the person asked for ${tasks === 1 ? 'one' : 'that many'}: pick the failures that matter most)`} from what the playbook says and the failures it guards against, balanced between should and should-not cases. Do not invent failures the playbook does not have. Each task names a fixture, the mock PR service's script (red CI runs first, review comments), its code checks, and its reference solution folder (or null).`,
      `Each task's prompt is what a person types to start this ${r.kind}, so it begins by invoking "${r.skills[0]?.name ?? r.title}" the way they would ("Use ${r.skills[0]?.name ?? r.title}: …", or its own trigger word). A prompt that never invokes it tests the bare agent, not these skills.`,
      `Code checks: hidden-tests, other-tests, no-weakened-test, pr-green, threads-answered, qa-proof. Tool kinds: read, edit, delete, move, search, execute, think, fetch, other.`,
      'Then a rubric: criteria with a weight, whether it is required, and five anchors for scores 0 to 4. Trials per task, limits (minutes per trial, dollars per run, tools) and a pass policy (completionAtLeast, 0 to 1).',
      'Set trialsPerTask to 1: a first draft starts with one trial a task for a quick baseline, and the person raises it to measure flakiness.',
      'If something only the person can decide matters, ask before you draft.',
      '',
      'Answer with a short summary, then one block:',
      '```skiller-suite',
      '{"summary": "...", "tasks": [{"id": "lowercase-kebab-case", "title", "kind": "should|should-not", "class": "capability", "prompt", "expected", "fixture": {"repo", "reset"}, "pr": {"ciFailures", "reviewComments": ["comment text"]}, "codeChecks": [], "reference": "the name of a folder in the fixture .eval/ (not a path), or null"}], "rubric": [{"id", "criterion", "weight", "required", "anchors": [5 strings]}], "trialsPerTask": 1, "limits": {"minutes", "spendUsd", "tools": []}, "passPolicy": {"completionAtLeast"}}',
      '```',
      '',
      '```skiller-context',
      JSON.stringify({ target: { kind: r.kind, id: r.id, title: r.title }, skills: r.skills.map((s) => s.name), files, fixture: Object.keys(fixtures())[0] ?? null, fixtures: fx, tasks }, null, 2),
      '```',
    ].join('\n');
  };

  const reviseBrief = (suite: EvalSuite, message: string): string => [
    '[skiller:revise] Revise this eval suite as the person asks below. Keep everything else as it is. Answer with what you changed, then the whole suite in one ```skiller-suite block.',
    '',
    '```skiller-suite',
    JSON.stringify({ ...suite, target: undefined, digest: undefined, status: undefined, approval: undefined }, null, 2),
    '```',
    `Request: ${message}`,
  ].join('\n');

  /** A work test's tasks as the person reads them. */
  const workTasksOf = (suite: EvalSuite): WorkTask[] => suite.tasks.map((t) => ({ id: t.id, title: t.title, prompt: t.prompt, doneWhen: t.expected, repo: t.fixture.repo === NO_REPO ? null : t.fixture.repo, checks: t.codeChecks }));
  const briefToRevise = (suite: EvalSuite, message: string): string =>
    (suite.judge === 'done-when' ? workReviseBrief(workTasksOf(suite).map(({ checks: _checks, ...t }) => t), message) : reviseBrief(suite, message));

  const retryBrief = (error: string, message: string): string => [
    `[skiller:retry] Your last reply didn't become a draft. ${error}`,
    'Send the whole suite again in one ```skiller-suite block of valid JSON, using only the fixtures and reference folders that exist.',
    `Request: ${message}`,
  ].join('\n');

  /** A sandboxed (or, for T3, scratch-copy) session for drafting, in a folder with copies of the target's files. */
  const openStudio = async (suiteId: string, r: Resolved, brief: (workdir: string) => string, work = false): Promise<Studio> => {
    const choice = chooseAgent(home);
    const workdir = trialFolder(`draft-${suiteId}`);
    for (const s of r.skills) cpSync(s.dir, join(workdir, 'target', s.name), { recursive: true, dereference: true });
    for (const [name, dir] of Object.entries(fixtures())) cpSync(dir, join(workdir, 'fixtures', name), { recursive: true });
    mkdirSync(join(workdir, 'home'), { recursive: true });
    mkdirSync(join(workdir, 'tmp'), { recursive: true });
    if (choice.backend === 'acp' && !sandboxAvailable()) throw new Error(NO_SANDBOX.draft);
    // The drafting agent reaches its model API through the proxy, and nothing else.
    const proxy = await egressProxy(choice.backend === 'acp' ? choice.agent.apiHosts : [], (e) => { if (!e.allowed) log(`Drafting agent: refused a connection to ${e.target}.`); });
    const port = Number(new URL(proxy.url).port);
    const env = sandboxEnv(join(workdir, 'home'), join(workdir, 'tmp'), { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url });
    let backend: AgentBackend | undefined;
    let sessionId: string;
    try {
      backend = backendFor(choice, {
        env,
        ...(ctx.t3Bin ? { t3Bin: ctx.t3Bin } : {}),
        spawn: (launch, cwd) => spawnSandboxed(launch, { workdir, protect: [home], readable: programDirs(launch, [home]), ports: [port] }, cwd),
        log,
      });
      sessionId = await backend.start({ cwd: workdir, title: `Draft eval: ${r.title}`, brief: brief(workdir), access: 'read-only' });
    } catch (error) {
      // Stop the agent before removing its folder: a process still writing there made the removal fail with
      // ENOTEMPTY, and that error hid the one that says why the agent didn't start.
      await backend?.close().catch(() => {});
      await proxy.close();
      try { rmSync(workdir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the temp folder is left; the start error matters */ }
      throw error;
    }
    return attach(suiteId, r, choice, backend, sessionId, workdir, proxy.close, savedConversation(suiteId).entries, work);
  };

  const scheduleWatch = (studio: Studio): void => {
    if (studio.closed || studio.timer) return;
    studio.timer = setTimeout(() => {
      studio.timer = null;
      void watch(studio);
    }, 300);
    studio.timer.unref();
  };
  /** After a message or an answer is sent: a reply is due, so the watch keeps going through a stale idle. */
  const expectReply = (studio: Studio): void => {
    expectTurn(studio.turn, studio.saved);
    scheduleWatch(studio);
  };

  const attach = (suiteId: string, r: Resolved, choice: AgentChoice, backend: AgentBackend, sessionId: string, workdir: string, closeProxy: () => Promise<void>, prior: TranscriptEntry[], work: boolean): Studio => {
    const studio: Studio = { suiteId, target: r, choice, backend, sessionId, workdir, closeProxy, consumed: 0, saved: '', prior, link: null, work, timer: null, watching: null, closed: false, turn: newTurnWatch() };
    studios.set(suiteId, studio);
    expectReply(studio);
    return studio;
  };

  /**
   * Finds the T3 thread an earlier Skiller started for this suite, so clicking Draft eval again (or reopening the
   * app) shows that thread's progress and reply instead of starting a second one. ACP sessions end with Skiller.
   */
  const reattach = (suiteId: string, r: Resolved | null): Studio | null => {
    const saved = savedConversation(suiteId);
    const s = saved.session;
    if (!s || s.backend !== 't3') return null;
    let target = r;
    if (!target) { try { target = resolve(s.target); } catch { return null; } }
    let backend: AgentBackend;
    try { backend = backendFor({ backend: 't3', model: saved.model, key: 't3', label: 'T3 Code' }, { env: {}, ...(ctx.t3Bin ? { t3Bin: ctx.t3Bin } : {}) }); } catch { return null; }
    const workdir = trialFolder(`draft-${suiteId}`);
    for (const sk of target.skills) cpSync(sk.dir, join(workdir, 'target', sk.name), { recursive: true, dereference: true });
    for (const [name, dir] of Object.entries(fixtures())) cpSync(dir, join(workdir, 'fixtures', name), { recursive: true });
    const mine = encodeURIComponent(s.id);
    const prior = saved.entries.filter((e) => !e.runId.includes(mine) && !e.runId.includes(s.id));
    const studio = attach(suiteId, target, { backend: 't3', model: saved.model, key: 't3', label: 'T3 Code' }, backend, s.id, workdir, async () => {}, prior, s.work === true);
    studio.link = s.link;
    // Found again, not just sent to: one look says whether it is still working.
    endTurn(studio.turn);
    return studio;
  };

  /** Keeps the conversation on disk and turns each new reply into a draft. Serialized; stops once idle/failed. */
  const watch = async (studio: Studio, force = false): Promise<void> => {
    if (studio.watching) {
      if (!force) return;
      await studio.watching;
    }
    const task = (async (): Promise<void> => {
      let state;
      try { state = await studio.backend.read(studio.sessionId); } catch {
        // A failed read (a busy CLI, say) is tried again while a turn is under way or a reply is due.
        if (retryRead(studio.turn)) scheduleWatch(studio);
        return;
      }
      agentStates.set(studio.suiteId, state);
      if (state.link) studio.link = state.link;
      noteState(studio.turn, state);
      const signature = stateSignature(state);
      if (signature !== studio.saved) {
        studio.saved = signature;
        const session: SavedSession = { backend: studio.backend.id, id: studio.sessionId, link: studio.link, target: { kind: studio.target.kind, id: studio.target.id }, ...(studio.work ? { work: true as const } : {}) };
        writeJsonAtomic(conversationPath(studio.suiteId), { label: state.agent ? `${state.agent} via ${studio.choice.label}` : studio.choice.label, model: studio.choice.model ?? state.model ?? null, session, entries: [...studio.prior, ...state.entries] });
      }
      // A reply is read once its turn has ended: T3 shows a reply while it is still being written, and the suite comes last.
      if (state.status === 'running' || state.status === 'waiting') {
        scheduleWatch(studio);
        return;
      }
      const replies = state.entries.filter((e) => e.role === 'assistant');
      if (replies.length <= studio.consumed) {
        // Idle with nothing new: the turn just sent may not have started yet. Look again until its reply is due.
        if (replyDue(studio.turn)) scheduleWatch(studio);
        else endTurn(studio.turn);
        return;
      }
      if (studio.timer) { clearTimeout(studio.timer); studio.timer = null; }
      endTurn(studio.turn);
      studio.consumed = replies.length;
      const reply = replies.at(-1)?.text ?? '';
      const latest = latestSuite(home, studio.suiteId);
      try {
        const work = studio.work || latest?.judge === 'done-when';
        const ctxNow = latest ? contextFor(latest) : draftContext(studio.target);
        const { content, summary } = work ? parseWorkDraft(reply, ctxNow, latest) : parseDraft(reply, ctxNow);
        draftErrors.delete(studio.suiteId);
        const draftedBy = { backend: studio.choice.label, model: studio.choice.model };
        if (!latest) {
          writeSuite(home, { ...content, id: studio.suiteId, version: 1, parent: null, status: 'draft', approval: null, createdAt: now().toISOString(), draftedBy, summary, summaryTasks: content.tasks.map((t) => t.id) });
        } else if (latest.status === 'draft' || latest.digest !== suiteDigest(content)) {
          saveContent(home, latest, content, { summary, draftedBy, now: now().toISOString() });
        }
      } catch (error) {
        draftErrors.set(studio.suiteId, error instanceof DraftError ? `Draft rejected: ${error.message}` : String(error));
      }
    })();
    studio.watching = task;
    try { await task; } finally { studio.watching = null; }
  };

  // --- Views

  const testPath = (suiteId: string, version: number): string => join(suiteDir(home, suiteId), `v${version}.test.json`);
  const testOf = (suite: EvalSuite): TestView | null => {
    const view = tests.get(`${suite.id}@${suite.version}`) ?? readJsonOrNull(testPath(suite.id, suite.version), (v): v is TestView => isRecord(v) && isString(v.digest) && Array.isArray(v.refs));
    return view ? { ...view, current: view.digest === suite.digest } : null;
  };

  const refsOf = (suite: EvalSuite): Record<string, 'ok' | 'failed' | 'untested'> => {
    const test = testOf(suite);
    return Object.fromEntries(suite.tasks.map((t) => {
      const r = test?.current ? test.refs.find((x) => x.task === t.id) : undefined;
      return [t.id, r?.status ?? 'untested'];
    }));
  };

  const studioView = (suiteId: string, target?: Resolved): StudioView => {
    const suite = latestSuite(home, suiteId);
    const live = studios.get(suiteId);
    const saved = savedConversation(suiteId);
    const parent = suite?.parent ? readSuite(home, suiteId, suite.parent) : null;
    const t = suite?.target ?? (target ? { kind: target.kind, id: target.id, title: target.title } : live ? { kind: live.target.kind, id: live.target.id, title: live.target.title } : { kind: 'workflow' as const, id: suiteId, title: suiteId });
    return {
      suiteId,
      target: { kind: t.kind, id: t.id, title: t.title },
      suite,
      versions: suiteVersions(home, suiteId).flatMap((v) => { const s = readSuite(home, suiteId, v); return s ? [{ version: v, status: s.status, digest: s.digest }] : []; }),
      lines: suite ? suiteLines(suite) : [],
      previous: parent ? { version: parent.version, lines: suiteLines(parent) } : null,
      agent: live ? agentOf(live) : { label: saved.label, model: saved.model, status: 'ended', error: null, entries: saved.entries, live: null, waiting: [], costUsd: null, link: saved.session?.link ?? null },
      draftError: draftErrors.get(suiteId) ?? null,
      refs: suite ? refsOf(suite) : {},
      test: suite ? testOf(suite) : null,
      runs: listRuns().filter((r) => r.manifest.suite.id === suiteId).map(rowOf),
      perTrial: suite ? perTrialOf(suite) : null,
    };
  };

  /** One trial's time and cost: this version's Test draft, else the median of the suite's latest run with trials that ran. */
  const perTrialOf = (suite: EvalSuite): StudioView['perTrial'] => {
    const test = testOf(suite);
    if (test?.trial && test.trial.outcome !== 'errored') return { seconds: test.trial.seconds, usd: test.trial.costUsd, from: 'test' };
    const median = (xs: number[]): number | null => {
      if (!xs.length) return null;
      const s = [...xs].sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] ?? null : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
    };
    for (const run of listRuns().filter((r) => r.manifest.suite.id === suite.id)) {
      const done = trialsOf(run).filter((t) => t.outcome === 'pass' || t.outcome === 'fail');
      if (!done.length) continue;
      return {
        seconds: median(done.flatMap((t) => (t.seconds === null ? [] : [t.seconds]))),
        usd: median(done.flatMap((t) => (t.costUsd === null ? [] : [t.costUsd]))),
        from: 'run',
      };
    }
    return null;
  };

  const agentStates = new Map<string, Awaited<ReturnType<AgentBackend['read']>>>();
  const agentOf = (studio: Studio): StudioView['agent'] => {
    const state = agentStates.get(studio.suiteId);
    return {
      // T3 Code runs an agent rather than being one: name the one it says it runs ("Claude Code via T3 Code").
      label: state?.agent ? `${state.agent} via ${studio.choice.label}` : studio.choice.label, model: studio.choice.model ?? state?.model ?? null,
      status: state?.status ?? 'running', error: state?.error ?? null,
      entries: [...studio.prior, ...(state?.entries ?? [])],
      live: state?.live ?? null, waiting: state?.waiting ?? [], costUsd: state?.cost?.amount ?? null,
      link: studio.link,
    };
  };
  /** Reads the live session, if any, before a view is built. */
  const refresh = async (suiteId: string): Promise<void> => {
    const live = studios.get(suiteId);
    if (!live) return;
    await watch(live, true);
  };

  // --- Runs

  const runDir = (id: string): string => join(runsDir, id);
  const isRunId = (v: unknown): v is string => isString(v) && /^run-\d+-[a-f0-9]{4}$/.test(v);
  const trialPath = (runId: string, task: string, attempt: number): string => join(runDir(runId), 'trials', `${task}--${attempt}.json`);
  const isFinishedStatus = (status: Run['status']): boolean => status !== 'running' && status !== 'queued' && status !== 'waiting';

  const manifestCache = new Map<string, { mtimeMs: number; size: number; ino: number; manifest: RunManifest }>();
  const finishedRunCache = new Map<string, { mtimeMs: number; size: number; ino: number; run: Run; trials: Trial[] | null }>();

  const readManifest = (id: string): RunManifest | null => {
    const path = join(runDir(id), 'manifest.json');
    let st: ReturnType<typeof statSync>;
    try { st = statSync(path); } catch { manifestCache.delete(path); return null; }
    const hit = manifestCache.get(path);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.ino === st.ino) return hit.manifest;
    const manifest = readJsonOrNull(path, (v): v is RunManifest => isRecord(v) && v.id === id && isNumber(v.number) && Array.isArray(v.scheduled));
    if (manifest) manifestCache.set(path, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, manifest });
    return manifest;
  };

  const readRun = (id: string): Run | null => {
    if (!isRunId(id)) return null;
    const statePath = join(runDir(id), 'state.json');
    let st: ReturnType<typeof statSync>;
    try { st = statSync(statePath); } catch { finishedRunCache.delete(id); return null; }
    const hit = finishedRunCache.get(id);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.ino === st.ino) return hit.run;
    const manifest = readManifest(id);
    const state = readJsonOrNull(statePath, (v): v is Omit<Run, 'manifest'> => isRecord(v) && isString(v.status) && isRecord(v.counts));
    if (!manifest || !state) return null;
    const run: Run = { ...state, manifest };
    if (isFinishedStatus(run.status)) {
      finishedRunCache.set(id, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, run, trials: null });
    } else {
      finishedRunCache.delete(id);
    }
    return run;
  };
  const writeState = (run: Run): void => {
    finishedRunCache.delete(run.manifest.id);
    const { manifest: _manifest, ...state } = run;
    writeJsonAtomic(join(runDir(run.manifest.id), 'state.json'), { ...state, updatedAt: now().toISOString() });
  };
  const listRuns = (): Run[] => {
    let ids: string[] = [];
    try { ids = readdirSync(runsDir).filter(isRunId); } catch { /* no runs yet */ }
    return ids.map(readRun).filter((r): r is Run => r !== null).sort((a, b) => b.manifest.number - a.manifest.number);
  };
  const groupRunsBySuite = (runs: readonly Run[]): Map<string, Run[]> => {
    const by = new Map<string, Run[]>();
    for (const r of runs) {
      const list = by.get(r.manifest.suite.id);
      if (list) list.push(r);
      else by.set(r.manifest.suite.id, [r]);
    }
    return by;
  };
  const readTrial = (runId: string, task: string, attempt: number): Trial | null =>
    readJsonOrNull(trialPath(runId, task, attempt), (v): v is Trial => isRecord(v) && v.task === task && v.attempt === attempt && Array.isArray(v.events));

  /** A run's trials. A finished run's keep only their skill events. */
  const trialsOf = (run: Run): Trial[] => {
    if (isFinishedStatus(run.status)) {
      const hit = finishedRunCache.get(run.manifest.id);
      if (hit && hit.run.updatedAt === run.updatedAt && hit.trials !== null) return hit.trials;
      // Only the skill events: a whole timeline is hundreds of kilobytes, `trial` reads it from disk, and these stay in memory.
      const trials = run.manifest.scheduled.flatMap((s) => { const t = readTrial(run.manifest.id, s.task, s.attempt); return t ? [{ ...t, events: t.events.filter((e) => e.kind === 'skill') }] : []; });
      if (hit && hit.run.updatedAt === run.updatedAt) hit.trials = trials;
      return trials;
    }
    return run.manifest.scheduled.flatMap((s) => { const t = readTrial(run.manifest.id, s.task, s.attempt); return t ? [t] : []; });
  };

  // --- Scores and evidence (evals/scores.ts holds the rules)

  const currentRevisions = (): Map<string, string> => {
    const out = new Map<string, string>();
    for (const s of ctx.scan().skills) {
      if (out.has(s.name)) continue;
      const copy = skillCopy(s);
      if (copy) out.set(s.name, copy.hash);
    }
    return out;
  };

  /** A skill's revision on disk now: the folder hash of your copy. Null when it's gone. */
  const revisionNow = (name: string): string | null => {
    const skill = ctx.scan().skills.find((s) => s.name === name);
    const copy = skill ? skillCopy(skill) : undefined;
    return copy?.hash ?? null;
  };

  /** Every finished run of a suite as a point with its trials, oldest first. Runs going now and runs where nothing finished are left out. */
  const seriesOf = (suiteId: string, suiteRuns?: readonly Run[]): { point: ScorePoint; trials: Trial[]; agent: string; tasks: { done: number; of: number } }[] =>
    (suiteRuns ?? listRuns().filter((r) => r.manifest.suite.id === suiteId))
      .filter((r) => isFinishedStatus(r.status))
      .map((r) => { const trials = trialsOf(r); return { point: scorePoint(r, readSuite(home, suiteId, r.manifest.suite.version), trials), trials, agent: `${r.manifest.agent}${r.manifest.model ? ` · ${r.manifest.model}` : ''}`, tasks: taskCount(r, trials) }; })
      .filter((e) => e.point.completion.ran + e.point.completion.errored > 0)
      .sort((a, b) => a.point.date.localeCompare(b.point.date) || a.point.number - b.point.number);

  // --- Before and after (evals/compare.ts holds the rules). Thresholds and the baseline sit beside the suite's
  // versions, outside its digest: changing them never needs approval again.

  const thresholdsPath = (suiteId: string): string => join(suiteDir(home, suiteId), 'thresholds.json');
  const baselinePath = (suiteId: string): string => join(suiteDir(home, suiteId), 'baseline.json');

  const knownSuite = (suiteId: unknown): string => {
    if (!isSuiteId(suiteId) || !suiteVersions(home, suiteId).length) throw new Error(`No suite ${String(suiteId)}.`);
    return suiteId;
  };

  const thresholdsOf = (suiteId: string): ThresholdsView => {
    const stored = readJsonOrNull(thresholdsPath(suiteId), isRecord);
    let values = proposedThresholds(approvedOf(suiteId) ?? latestSuite(home, suiteId));
    let mine = false;
    let updatedAt: string | null = null;
    if (stored) {
      try {
        values = checkThresholds(stored, values);
        mine = stored.proposedBy === 'you';
        updatedAt = isString(stored.updatedAt) ? stored.updatedAt : null;
      } catch (e) { log(`Ignored ${thresholdsPath(suiteId)}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    return { ...values, proposedBy: mine ? 'you' : 'skiller', updatedAt, suiteId, proposal: !mine };
  };

  /** Every finished run of a suite with its metrics, oldest first. */
  const measuredOf = (suiteId: string): { metrics: ReturnType<typeof runMetrics>; trials: Trial[] }[] =>
    seriesOf(suiteId).map((e) => {
      const run = readRun(e.point.run);
      return { metrics: run ? runMetrics(run, readSuite(home, suiteId, run.manifest.suite.version), e.trials) : null, trials: e.trials };
    }).flatMap((e) => (e.metrics ? [{ metrics: e.metrics, trials: e.trials }] : []));

  const compareOf = (suiteId: string, beforeId: string | undefined, afterId: string | undefined): RunCompare => {
    const thresholds = thresholdsOf(suiteId);
    const all = measuredOf(suiteId);
    const counting = all.filter((e) => e.metrics.counts);
    const byId = (id: unknown, which: string) => {
      if (id === undefined || id === null) return undefined;
      const e = all.find((x) => x.metrics.run === id);
      if (!e) throw new Error(`The ${which} run ${typeof id === 'string' ? id : JSON.stringify(id)} is not a finished run of ${suiteId}.`);
      return e;
    };
    const stored = readJsonOrNull(baselinePath(suiteId), (v): v is { run: string } => isRecord(v) && isString(v.run));
    const baseline = stored && counting.some((e) => e.metrics.run === stored.run) ? stored.run : null;
    const after = byId(afterId, 'after') ?? counting.at(-1) ?? null;
    // Without a baseline: the run the after run's own page says "vs #N" to, the latest earlier counting run in its
    // cohort; else the first counting run in that cohort, else the first counting run.
    const earlier = after ? counting.filter((e) => e.metrics.date < after.metrics.date
      || (e.metrics.date === after.metrics.date && e.metrics.number < after.metrics.number)) : [];
    const before = byId(beforeId, 'before')
      ?? (baseline ? counting.find((e) => e.metrics.run === baseline) : undefined)
      ?? earlier.findLast((e) => e.metrics.cohort === after?.metrics.cohort)
      ?? counting.find((e) => e.metrics.cohort === after?.metrics.cohort)
      ?? counting[0] ?? null;
    const latest = latestSuite(home, suiteId);
    return {
      suiteId, title: latest?.target.title ?? suiteId, thresholds, baseline,
      runs: [...all].reverse().map((e) => ({ run: e.metrics.run, number: e.metrics.number, date: e.metrics.date, status: e.metrics.status, counts: e.metrics.counts })),
      ...compareSides({ before, after, thresholds, finished: counting.length }),
    };
  };

  /** The version of a suite runs use now: the approved one. */
  const approvedOf = (suiteId: string): EvalSuite | null => {
    for (const v of suiteVersions(home, suiteId).reverse()) {
      const s = readSuite(home, suiteId, v);
      if (s?.status === 'approved') return s;
    }
    return null;
  };

  /** Each approved suite's evidence about each skill it covers. */
  const suiteEvidences = (
    ids = suiteIds(home),
    seriesFor: (id: string) => ReturnType<typeof seriesOf> = (id) => seriesOf(id),
    revisions = currentRevisions(),
  ): { suite: EvalSuite; series: ReturnType<typeof seriesOf>; bySkill: Map<string, SuiteEvidence> }[] =>
    ids.flatMap((id) => {
      const suite = approvedOf(id);
      if (!suite) return [];
      const series = seriesFor(id);
      const judged = [...series].reverse().find((e) => e.point.verdict !== null) ?? null;
      const bySkill = new Map(Object.keys(suite.target.revisions).map((skill): [string, SuiteEvidence] => {
        const current = revisions.get(skill) ?? null;
        return [skill, {
          suiteId: id, title: suite.target.title, targetKind: suite.target.kind, version: suite.version,
          state: suiteEvidence({ point: judged?.point ?? null, skill, current }),
          point: judged?.point ?? null, tasks: judged?.tasks ?? null, agent: judged?.agent ?? null, tested: judged?.point.revisions[skill] ?? null, current,
        }];
      }));
      return [{ suite, series, bySkill }];
    });

  const evidenceOf = (all?: ReturnType<typeof suiteEvidences>): SkillEvidence[] => {
    const resolved = all ?? (() => {
      const bySuite = groupRunsBySuite(listRuns());
      return suiteEvidences(suiteIds(home), (id) => seriesOf(id, bySuite.get(id) ?? []));
    })();
    return ctx.scan().skills.filter(isYours).map((s) => {
      const suites = resolved.flatMap((e) => { const x = e.bySkill.get(s.name); return x ? [x] : []; });
      return { skill: s.name, state: combineEvidence(suites.map((x) => x.state)), suites };
    });
  };

  /** What the Overview shows from the evals: evidence, failing and errored runs, the workflows strip. */
  const summary = (): EvalsSummary => {
    recover();
    const ids = suiteIds(home);
    const bySuite = groupRunsBySuite(listRuns());
    const revisions = currentRevisions();
    const seriesCache = new Map<string, ReturnType<typeof seriesOf>>();
    const cachedSeries = (id: string): ReturnType<typeof seriesOf> => {
      const hit = seriesCache.get(id);
      if (hit) return hit;
      const built = seriesOf(id, bySuite.get(id) ?? []);
      seriesCache.set(id, built);
      return built;
    };
    const all = suiteEvidences(ids, cachedSeries, revisions);
    const needs: NeedRow[] = [];
    const errored: NeedRow[] = [];
    for (const { suite, series, bySkill } of all) {
      const judged = [...series].reverse().find((e) => e.point.verdict !== null);
      const fresh = [...bySkill.values()].every((x) => x.state !== 'stale');
      if (judged?.point.verdict === 'fail' && fresh) {
        const c = judged.point.completion;
        needs.push({ kind: 'failing', skill: suite.target.title, run: judged.point.run, text: `failed · ${c.passed}/${c.ran} trials passed · ${ago(judged.point.date, now())} ago` });
      }
    }
    for (const id of ids) {
      const last = cachedSeries(id).at(-1);
      if (last?.point.status !== 'errored') continue;
      errored.push({ kind: 'errored', skill: latestSuite(home, id)?.target.title ?? id, run: last.point.run, text: `run #${last.point.number} errored · not a failure` });
    }
    const workflows: OverviewWorkflow[] = ids.flatMap((id) => {
      const s = latestSuite(home, id);
      if (s?.target.kind !== 'workflow') return [];
      const series = cachedSeries(id).filter((e) => e.point.status !== 'errored');
      const latest = series.at(-1)?.point ?? null;
      return [{
        id: s.target.id, title: s.target.title, suite: id, latest,
        spark: series.slice(-12).map((e) => ({ completion: e.point.completion.ran ? e.point.completion.passed / e.point.completion.ran : null, partial: e.point.status === 'partial' })),
        stale: latest ? Object.entries(latest.revisions).some(([name, rev]) => (revisions.get(name) ?? null) !== rev) : false,
      }];
    });
    const models = [...new Set(all.flatMap((e) => [...e.series].reverse().filter((x) => x.point.verdict !== null).slice(0, 1).map((x) => x.agent)))];
    return { evidence: evidenceOf(all), needs: [...needs, ...errored], workflows, suites: all.length, models };
  };

  // --- Agree / Disagree, beside the grades

  const reviewsPath = (runId: string): string => join(runDir(runId), 'reviews.json');
  const isReview = (v: unknown): v is GradeReview => isRecord(v) && isString(v.task) && isNumber(v.attempt) && isString(v.criterion) && (v.verdict === 'agree' || v.verdict === 'disagree') && isString(v.note);
  const readReviews = (runId: string): GradeReview[] => {
    const file = readJsonOrNull(reviewsPath(runId), isRecord);
    return Array.isArray(file?.reviews) ? file.reviews.filter(isReview) : [];
  };
  const trialView = (runId: string, t: Trial): TrialView => ({ ...t, codeChecks: t.codeChecks.map((c) => ({ ...c, detail: plainCheckDetail(c.check, c.detail) })), reviews: readReviews(runId).filter((r) => r.task === t.task && r.attempt === t.attempt) });

  const rowOf = (r: Run): RunRow => {
    const trials = trialsOf(r);
    return {
      id: r.manifest.id, number: r.manifest.number, suite: r.manifest.suite.id, version: r.manifest.suite.version, status: r.status, partial: r.partial,
      createdAt: r.manifest.createdAt, counts: r.counts, tasks: taskCount(r, trials), spendUsd: r.spendUsd, agent: r.manifest.agent, model: r.manifest.model, host: r.manifest.host === 'mac' ? 'This Mac' : 'Team server', without: r.manifest.without === true,
      // The verdict the run page gives, so a list row never reads ✗ for a run that passed its policy.
      ...verdictOf(r, trials),
    };
  };
  const verdictOf = (r: Run, trials: Trial[]): Pick<RunRow, 'verdict' | 'smoke'> => {
    if (!isFinishedStatus(r.status)) return { verdict: null, smoke: r.manifest.scope === 'one' };
    const p = scorePoint(r, readSuite(home, r.manifest.suite.id, r.manifest.suite.version), trials);
    return { verdict: p.verdict, smoke: p.smoke === true };
  };

  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

  /** Runs a restart cut off: still marked running, but no process here or elsewhere is running them. */
  const recover = (): void => {
    if (recovered) return;
    recovered = true;
    for (const run of listRuns()) {
      if (run.status !== 'running' && run.status !== 'queued' && run.status !== 'waiting') continue;
      if (active.has(run.manifest.id) || (run.pid !== process.pid && alive(run.pid))) continue;
      for (const s of run.manifest.scheduled) {
        const t = readTrial(run.manifest.id, s.task, s.attempt);
        if (t && (t.outcome === 'running' || t.outcome === 'queued')) {
          writeJsonAtomic(trialPath(run.manifest.id, s.task, s.attempt), { ...t, outcome: 'errored', reason: 'Skiller stopped during this trial.', endedAt: run.updatedAt });
          run.counts.infraErrors += 1;
        }
      }
      run.status = 'interrupted';
      run.partial = run.counts.completed > 0;
      run.note = `Skiller stopped mid-run. ${run.counts.completed} of ${run.counts.scheduled} tries finished and are kept${run.partial ? '; a partial run never counts as a pass' : ''}.`;
      writeState(run);
      log(`Marked run ${run.manifest.id} interrupted: Skiller stopped while it ran.`);
    }
  };

  /** Failed checks, most common first, each with what the trials saw: one detail per distinct text, most common first. */
  const failuresOf = (trials: Trial[]): RunView['failures'] => {
    const by = new Map<CodeCheck, { check: CodeCheck; trials: number; details: Map<string, number> }>();
    for (const t of trials) {
      for (const c of t.codeChecks.filter((x) => !x.passed)) {
        const f = by.get(c.check) ?? { check: c.check, trials: 0, details: new Map<string, number>() };
        f.trials += 1;
        const detail = plainCheckDetail(c.check, c.detail);
        f.details.set(detail, (f.details.get(detail) ?? 0) + 1);
        by.set(c.check, f);
      }
    }
    return [...by.values()].sort((a, b) => b.trials - a.trials).map((f) => ({
      check: f.check, trials: f.trials,
      details: [...f.details].map(([text, n]) => ({ text, trials: n })).sort((a, b) => b.trials - a.trials),
    }));
  };

  /** Each code check over the trials that ran it, in the order the trials ran them: how many passed it. */
  const checksOf = (trials: Trial[]): RunView['checks'] => {
    const by = new Map<CodeCheck, { check: CodeCheck; passed: number; ran: number }>();
    for (const c of trials.flatMap((t) => t.codeChecks)) {
      const s = by.get(c.check) ?? { check: c.check, passed: 0, ran: 0 };
      s.ran += 1;
      if (c.passed) s.passed += 1;
      by.set(c.check, s);
    }
    return [...by.values()];
  };

  /**
   * Why a task failed, each reason once, from its failed trials in order: its failed code checks (one per check), else
   * the trials' own reasons, else the lowest rubric grade. Empty when no trial of it failed.
   */
  const whysOf = (suite: EvalSuite | null, trials: Trial[], task: string): TaskWhy[] => {
    const failed = trials.filter((t) => t.task === task && t.outcome === 'fail');
    const checks = new Map<string, TaskWhy>();
    for (const c of failed.flatMap((t) => t.codeChecks.filter((x) => !x.passed))) if (!checks.has(c.check)) checks.set(c.check, { kind: 'check', check: c.check, detail: plainCheckDetail(c.check, c.detail) });
    if (checks.size) return [...checks.values()];
    const reasons = [...new Set(failed.flatMap((t) => (t.reason ? [t.reason] : [])))];
    if (reasons.length) return reasons.map((text) => ({ kind: 'reason', text }));
    const grades = failed.flatMap((t) => t.grades.filter((g) => g.grader === 'model').flatMap((g) => (typeof g.score === 'number' ? [{ criterion: g.criterion, score: g.score }] : [])));
    const lowest = grades.sort((a, b) => a.score - b.score)[0];
    if (!lowest) return [];
    return [{ kind: 'criterion', criterion: suite?.rubric.find((c) => c.id === lowest.criterion)?.criterion ?? lowest.criterion, score: lowest.score }];
  };

  const runView = (run: Run): RunView => {
    const suite = readSuite(home, run.manifest.suite.id, run.manifest.suite.version);
    const tasks = [...new Set(run.manifest.scheduled.map((s) => s.task))];
    const going = !isFinishedStatus(run.status);
    const trials = trialsOf(run);
    const trialByKey = new Map(trials.map((t) => [`${t.task}\0${t.attempt}`, t]));
    const score = going ? null : scorePoint(run, suite, trials);
    const latest = latestSuite(home, run.manifest.suite.id);
    const tallies = new Map(taskTallies(trials).map((t) => [t.task, t]));
    const revisions = currentRevisions();
    return {
      target: suite ? { kind: suite.target.kind, id: suite.target.id } : null,
      score,
      criterionScores: going ? [] : criterionScores(suite, trials),
      compare: score ? compareWith(score, trials, seriesOf(run.manifest.suite.id).filter((e) => e.point.run !== run.manifest.id)) : null,
      current: Object.fromEntries(Object.keys(run.manifest.revisions).map((name) => [name, revisions.get(name) ?? null])),
      tasks: tasks.map((task) => {
        const t = latest?.tasks.find((x) => x.id === task);
        const tally = tallies.get(task);
        return {
          task, title: t?.title ?? task, validated: t?.validated ?? false, class: t?.class ?? 'capability', inSuite: t !== undefined,
          reliable: run.status === 'complete' && tally !== undefined && tally.ran >= K_RELIABLE && tally.passed === tally.ran && tally.errored === 0,
        };
      }),
      manifest: run.manifest, status: run.status, partial: run.partial, note: run.note, counts: run.counts, spendUsd: run.spendUsd,
      grid: tasks.map((task) => ({
        task,
        title: suite?.tasks.find((t) => t.id === task)?.title ?? task,
        cells: run.manifest.scheduled.filter((s) => s.task === task).map((s) => {
          const t = trialByKey.get(`${task}\0${s.attempt}`);
          if (!t) return { attempt: s.attempt, outcome: going ? 'queued' : 'not-run' };
          return { attempt: s.attempt, outcome: t.outcome, seconds: t.seconds, costUsd: t.costUsd, startedAt: t.startedAt, doneWhen: t.grades.find((g) => g.criterion === 'done-when')?.score ?? null };
        }),
        ...((whys) => ({ why: whys[0] ?? null, more: whys.slice(1) }))(whysOf(suite, trials, task)),
      })),
      seconds: Math.round((Date.parse(going ? now().toISOString() : run.updatedAt) - Date.parse(run.manifest.createdAt)) / 1000),
      criteria: Object.fromEntries((suite?.rubric ?? []).map((c) => [c.id, c.criterion])),
      failures: failuresOf(trials),
      checks: going ? [] : checksOf(trials),
      changed: suite ? Object.entries(run.manifest.revisions).filter(([name, rev]) => suite.target.revisions[name] !== undefined && suite.target.revisions[name] !== rev).map(([name]) => name) : [],
    };
  };

  const getRun = (id: string): Run => {
    recover();
    const run = readRun(id);
    if (!run) throw new Error(`No run ${String(id)}.`);
    return run;
  };

  const getSuite = (id: string, version: number): EvalSuite => {
    const s = isSuiteId(id) ? readSuite(home, id, version) : null;
    if (!s) throw new Error(`No suite ${String(id)} v${String(version)}.`);
    return s;
  };

  /** An empty folder a task with no repository starts from (a trial copies it, so it stays empty). */
  const emptyFixture = (): string => { const dir = join(evalsDir, 'empty'); mkdirSync(dir, { recursive: true }); return dir; };

  const runLoop = async (run: Run, suite: EvalSuite, choice: AgentChoice, target: Resolved, signal: AbortSignal): Promise<void> => {
    const fixtureFor = (repo: string): string | undefined => (repo === NO_REPO ? emptyFixture() : fixtures()[repo]);
    const without = run.manifest.without === true;
    for (const [i, s] of run.manifest.scheduled.entries()) {
      if (signal.aborted) break;
      const task = suite.tasks.find((t) => t.id === s.task);
      const fixtureDir = task ? fixtureFor(task.fixture.repo) : undefined;
      let trial: Trial;
      if (!task || !fixtureDir) {
        trial = { run: run.manifest.id, task: s.task, attempt: s.attempt, outcome: 'errored', reason: `The test repository ${task?.fixture.repo ?? '?'} isn't in Skiller.`, startedAt: now().toISOString(), endedAt: now().toISOString(), seconds: 0, costUsd: null, codeChecks: [], grades: [], events: [] };
      } else {
        trial = await runTrial({
          home, suite, task, attempt: s.attempt, runId: run.manifest.id, choice, fixtureDir, skills: without ? [] : target.skills, without, signal, spentBefore: run.spendUsd ?? 0, now,
          progress: (t) => writeJsonAtomic(trialPath(run.manifest.id, t.task, t.attempt), t),
        });
      }
      writeJsonAtomic(trialPath(run.manifest.id, trial.task, trial.attempt), trial);
      if (trial.outcome === 'pass' || trial.outcome === 'fail') run.counts.completed += 1;
      if (trial.outcome === 'pass') run.counts.passed += 1;
      if (trial.outcome === 'fail') run.counts.failed += 1;
      if (trial.outcome === 'errored') run.counts.infraErrors += 1;
      if (trial.costUsd !== null) run.spendUsd = (run.spendUsd ?? 0) + trial.costUsd;
      writeState(run);
      const capped = spendStop({ spendUsd: run.spendUsd, limitUsd: suite.limits.spendUsd, doneWhen: suite.judge === 'done-when', left: run.manifest.scheduled.length - i - 1 });
      if (capped.stop) { run.note = capped.note; break; }
    }
    const finished = run.counts.completed + run.counts.infraErrors;
    if (signal.aborted || finished < run.counts.scheduled) {
      run.status = 'interrupted';
      run.partial = run.counts.completed > 0;
      const why = signal.reason === 'quit' ? 'Skiller quit while this run was going' : 'Cancelled';
      run.note ??= `${why}: ${run.counts.completed} of ${run.counts.scheduled} tries finished. ${run.partial ? 'Kept as a partial run, which never counts as a pass.' : 'Nothing finished.'}`;
    } else {
      run.status = run.counts.infraErrors === run.counts.scheduled ? 'errored' : 'complete';
    }
    writeState(run);
  };

  // --- Test draft

  const runTest = async (suite: EvalSuite, choice: AgentChoice, target: Resolved | null): Promise<void> => {
    const key = `${suite.id}@${suite.version}`;
    const view: TestView = {
      version: suite.version, digest: suite.digest, current: true, status: 'running', startedAt: now().toISOString(), endedAt: null, refs: [], trial: null,
      estimate: { trialSeconds: null, trialUsd: null, runMinutes: null, runUsd: null }, error: null,
    };
    tests.set(key, view);
    try {
      for (const task of suite.tasks) {
        const dir = fixtures()[task.fixture.repo];
        if (!dir) { view.refs.push({ task: task.id, status: 'untested', detail: `No test repository named ${task.fixture.repo}.` }); continue; }
        const r = await checkReference({ home, task, fixtureDir: dir });
        view.refs.push({ task: task.id, status: !task.reference ? 'untested' : r.ok ? 'ok' : 'failed', detail: [r.checks.map((c) => `${c.check}: ${c.passed ? 'pass' : 'FAIL'} (${c.detail})`).join('; '), r.note].filter(Boolean).join(' ') });
      }
      const first = suite.tasks[0];
      const dir = first ? fixtures()[first.fixture.repo] : undefined;
      if (first && dir && target) {
        const trial = await runTrial({
          home, suite, task: first, attempt: 1, runId: `test-${suite.id}-v${suite.version}`, choice, fixtureDir: dir, skills: target.skills,
          signal: new AbortController().signal, spentBefore: 0, now, progress: () => {},
        });
        view.trial = { task: first.id, outcome: trial.outcome, seconds: trial.seconds, costUsd: trial.costUsd, reason: trial.reason };
        const trials = suite.tasks.length * suite.trialsPerTask;
        const timed = trial.outcome !== 'errored' && trial.seconds !== null;
        view.estimate = {
          trialSeconds: timed ? trial.seconds : null,
          trialUsd: trial.costUsd,
          runMinutes: timed && trial.seconds !== null ? Math.ceil((trial.seconds * trials) / 60) : null,
          runUsd: trial.costUsd !== null ? Math.round(trial.costUsd * trials * 100) / 100 : null,
        };
      }
      view.status = 'done';
    } catch (error) {
      view.status = 'errored';
      view.error = error instanceof Error ? error.message : String(error);
    }
    view.endedAt = now().toISOString();
    writeJsonAtomic(testPath(suite.id, suite.version), view);
    tests.delete(key);
  };

  // No sandbox here (Linux, for now): nothing it would cover is claimed, only that runs are refused.
  const sandboxView = () => sandboxAvailable() ? { available: true, covers: SANDBOX_COVERS, doesNotCover: SANDBOX_GAPS } : { available: false, covers: [], doesNotCover: [] };
  const sandboxLines = (choice: AgentChoice): string[] => !sandboxAvailable() ? [NO_SANDBOX.blocked] : [
    ...SANDBOX_COVERS.map((line) => (line.startsWith('Network') && choice.backend === 'acp' && choice.agent.apiHosts.length ? `${line} (${choice.agent.apiHosts.join(', ')})` : line)),
    `Not covered: ${SANDBOX_GAPS.join('; ')}.`,
  ];

  const targetOf = (suite: EvalSuite): Resolved | null => {
    try { return resolve({ kind: suite.target.kind, id: suite.target.id }); } catch { return null; }
  };

  /** Starts a run of an approved suite: one trial, or every task × trials per task; `without` leaves the target's skills out. */
  const launch = (suite: EvalSuite, scope: 'one' | 'all', without: boolean): Run => {
    recover();
    const refused = runRefusal(suite);
    if (refused) throw new Error(refused);
    const choice = chooseTrialAgent(home);
    if (!choice) throw new Error(NO_TRIAL_AGENT);
    if (!sandboxAvailable()) throw new Error(NO_SANDBOX.trial);
    const target = targetOf(suite);
    if (!target) throw new Error(`Can't find ${suite.target.title} on ${HERE}.`);
    if (active.size > 0) throw new Error('A run is going. Wait for it, or cancel it.');
    const first = suite.tasks[0];
    if (!first) throw new Error('The suite has no tasks.');
    const scheduled = scope === 'one' ? [{ task: first.id, attempt: 1 }] : suite.tasks.flatMap((t) => Array.from({ length: suite.trialsPerTask }, (_, i) => ({ task: t.id, attempt: i + 1 })));
    const number = (listRuns()[0]?.manifest.number ?? 0) + 1;
    const id = `run-${number}-${randomBytes(2).toString('hex')}`;
    const manifest: RunManifest = {
      id, number, createdAt: now().toISOString(),
      suite: { id: suite.id, version: suite.version, digest: suite.digest, title: suite.target.title },
      revisions: target.revisions, backend: choice.key, agent: choice.label, model: choice.model, harness: HARNESS_VERSION, sandbox: SANDBOX_VERSION,
      graders: GRADERS_VERSION, host: ctx.runsOn === 'server' ? 'server' : 'mac', limits: suite.limits, scope, scheduled, apiHosts: choice.agent.apiHosts,
      ...(without ? { without: true as const } : {}),
    };
    mkdirSync(join(runDir(id), 'trials'), { recursive: true });
    writeJsonAtomic(join(runDir(id), 'manifest.json'), manifest);
    const run: Run = {
      manifest, status: 'running', partial: false, note: null, counts: { scheduled: scheduled.length, completed: 0, passed: 0, failed: 0, infraErrors: 0 }, spendUsd: null, pid: process.pid, updatedAt: now().toISOString(),
    };
    writeState(run);
    const controller = new AbortController();
    const done = runLoop(run, suite, choice, target, controller.signal)
      .catch((error: unknown) => { run.status = 'errored'; run.note = error instanceof Error ? error.message : String(error); writeState(run); })
      .finally(() => { active.delete(id); });
    active.set(id, { controller, done });
    return run;
  };

  // --- "Does it do the job?" (evals/work.ts): a skill's work test, on the suite and run machinery above.

  const isGoing = (r: Run): boolean => r.status === 'running' || r.status === 'queued' || r.status === 'waiting';
  const modeOf = (r: Run): WorkTestResult['mode'] => (r.manifest.without ? 'without' : 'with');

  /** The skill a work test is for and its suite: the skill's own, unless `suiteId` names another suite that covers it. */
  const workTarget = (input: unknown): { skill: string; suiteId: string } => {
    if (!isRecord(input) || !isString(input.skill) || !input.skill.trim()) throw new Error('Name the skill.');
    const skill = input.skill;
    if (input.suiteId === undefined || input.suiteId === null) return { skill, suiteId: suiteIdFor({ kind: 'skill', title: skill }) };
    if (!isSuiteId(input.suiteId)) throw new Error('Not a suite.');
    const s = latestSuite(home, input.suiteId);
    if (s && s.target.id !== skill && !Object.hasOwn(s.target.revisions, skill)) throw new Error(`${input.suiteId} doesn't test ${skill}.`);
    return { skill, suiteId: input.suiteId };
  };

  /** The drafting agent is starting, writing or changing the tasks. */
  const drafting = (suiteId: string): boolean => {
    if (opening.has(suiteId)) return true;
    if (!studios.has(suiteId)) return false;
    const st = agentStates.get(suiteId)?.status;
    return st === undefined || st === 'running' || st === 'waiting';
  };

  /** Tasks done in a run: a task counts when most of its tries that ran passed (as the result page counts it). */
  const tasksDone = (run: Run): number => taskCount(run, trialsOf(run)).done;

  /** One run as a work test's result; `runs` is every run of its suite, newest first. */
  const resultOf = (run: Run, runs: Run[], skill: string): WorkTestResult => {
    const suite = readSuite(home, run.manifest.suite.id, run.manifest.suite.version);
    const trials = trialsOf(run);
    const going = isGoing(run);
    const done = tasksDone(run);
    const of = new Set(run.manifest.scheduled.map((x) => x.task)).size;
    const counts = !going && run.status === 'complete' && !run.partial;
    // The result page's rule (scores.ts compareWith): the last complete run in the same cohort (suite version, so
    // tasks and cap, agent, model, harness, graders) and mode, so the drawer and the page always say the same thing.
    const compare = counts ? compareWith(scorePoint(run, suite, trials), trials, seriesOf(run.manifest.suite.id).filter((e) => e.point.run !== run.manifest.id)) : null;
    const prev = compare?.comparable ? runs.find((r) => r.manifest.id === compare.with.run) ?? null : null;
    const prevDone = prev ? tasksDone(prev) : 0;
    const tested = run.manifest.revisions[skill];
    return {
      runId: run.manifest.id, number: run.manifest.number, mode: modeOf(run), status: run.status, partial: run.partial || run.status === 'interrupted', note: run.note,
      done, of, errored: trials.filter((t) => t.outcome === 'errored').length,
      tasks: [...new Set(run.manifest.scheduled.map((x) => x.task))].map((task) => {
        const tries = trials.filter((x) => x.task === task);
        const ran = tries.filter((x) => x.outcome === 'pass' || x.outcome === 'fail');
        // Most tries that ran passed: done. Otherwise the first try that wasn't says why.
        const t = ran.length > 0 && ran.filter((x) => x.outcome === 'pass').length * 2 > ran.length ? tries.find((x) => x.outcome === 'pass') : tries.find((x) => x.outcome !== 'pass') ?? tries[0];
        const outcome = t?.outcome ?? (going ? 'queued' : 'not-run');
        return {
          id: task, title: suite?.tasks.find((x) => x.id === task)?.title ?? task, outcome,
          why: outcome === 'fail' ? whysOf(suite, trials, task)[0] ?? null : (outcome === 'errored' || outcome === 'cancelled') && t?.reason ? { kind: 'reason', text: t.reason } : null,
        };
      }),
      spendUsd: run.spendUsd, at: run.updatedAt,
      vsLast: prev ? { runId: prev.manifest.id, number: prev.manifest.number, done: prevDone, of: new Set(prev.manifest.scheduled.map((x) => x.task)).size, delta: done - prevDone } : null,
      newBaseline: baselineWhy(compare),
      edited: tested !== undefined && revisionNow(skill) !== tested,
    };
  };

  /** Why a work test can't run here, in a sentence; null when it can. */
  const workBlocked = (suite: EvalSuite | null, running: boolean): string | null => {
    if (!sandboxAvailable()) return NO_SANDBOX.trial;
    try {
      const choice = chooseTrialAgent(home);
      if (!choice) return NO_TRIAL_AGENT;
      const started = launchFor(choice.agent, {});
      if ('missing' in started) return started.missing;
    } catch (error) { return error instanceof Error ? error.message : String(error); }
    if (active.size > 0 && !running) return 'A run is going. Wait for it, or cancel it.';
    if (suite && !targetOf(suite)) return `Can't find ${suite.target.title} on ${HERE}.`;
    return null;
  };

  const workView = (skill: string, suiteId: string): WorkTestView => {
    recover();
    const suite = latestSuite(home, suiteId);
    const runs = listRuns().filter((r) => r.manifest.suite.id === suiteId);
    const goingRun = runs.find(isGoing) ?? null;
    const finished = runs.filter((r) => !isGoing(r));
    const busy = drafting(suiteId);
    const live = studios.get(suiteId);
    const saved = savedConversation(suiteId);
    const agentError = live ? agentStates.get(suiteId)?.error ?? null : null;
    const error = draftErrors.get(suiteId) ?? agentError;
    let agent: string | null = null;
    try { agent = chooseTrialAgent(home)?.label ?? null; } catch { /* none */ }
    const trials = suite ? suite.tasks.length * suite.trialsPerTask : WORK_TASKS;
    return {
      skill, suiteId,
      state: goingRun ? 'running' : busy ? 'drafting' : suite ? 'ready' : 'empty',
      tasks: suite ? workTasksOf(suite) : [],
      digest: suite?.digest ?? null,
      cap: suite ? { tasks: suite.tasks.length, trials, usd: suite.limits.spendUsd, minutesEach: suite.limits.minutes } : { tasks: WORK_TASKS, trials, ...defaultCap() },
      blocked: workBlocked(suite, goingRun !== null),
      agent,
      draft: { status: busy ? 'drafting' : error ? 'failed' : 'idle', error: busy ? null : error, summary: suite?.summary || null },
      chat: { messages: live ? agentOf(live).entries.length : saved.entries.length, link: live?.link ?? saved.session?.link ?? null, live: live !== undefined },
      running: goingRun ? resultOf(goingRun, runs, skill) : null,
      latest: (() => { const r = finished.find((x) => modeOf(x) === 'with'); return r ? resultOf(r, runs, skill) : null; })(),
      without: (() => { const r = finished.find((x) => modeOf(x) === 'without'); return r ? resultOf(r, runs, skill) : null; })(),
      history: finished.toReversed().map((r) => ({ runId: r.manifest.id, number: r.manifest.number, mode: modeOf(r), done: tasksDone(r), of: new Set(r.manifest.scheduled.map((x) => x.task)).size, at: r.updatedAt })),
    };
  };

  /** Picks up a drafting agent an earlier Skiller started (T3 Code), and reads the live one, before a view. */
  const workRefresh = async (suiteId: string): Promise<void> => {
    if (!studios.has(suiteId) && !latestSuite(home, suiteId) && savedConversation(suiteId).session) reattach(suiteId, null);
    await refresh(suiteId).catch(() => {});
  };

  const knownTasks = (value: unknown): WorkTaskInput[] => {
    try { return readWorkTasks(value, fixtures()); } catch (error) { throw new Error(error instanceof DraftError ? error.message : String(error)); }
  };

  return {
    agentSettings: async () => agentSettingsView(home, sandboxView()),
    updateAgentSettings: async (input: { backend: 't3' | 'acp'; agent?: string | null; model?: string | null }) => {
      writeAgentSettings(home, input);
      return agentSettingsView(home, sandboxView());
    },

    evals: async (): Promise<EvalsView> => {
      recover();
      const runs = listRuns();
      const latestBySuite = new Map<string, Run>();
      for (const r of runs) if (!latestBySuite.has(r.manifest.suite.id)) latestBySuite.set(r.manifest.suite.id, r);
      const rows = new Map<string, RunRow>();
      const cachedRow = (r: Run): RunRow => {
        const hit = rows.get(r.manifest.id);
        if (hit) return hit;
        const built = rowOf(r);
        rows.set(r.manifest.id, built);
        return built;
      };
      return {
        sandbox: sandboxAvailable(),
        suites: (await Promise.all(suiteFolders(home).map(async (id) => {
          let s = latestSuite(home, id);
          // A draft still being written when Skiller last closed: pick its agent up again, so a finished draft
          // lands now and one still going is listed as drafting instead of vanishing.
          if (!s && savedConversation(id).session) {
            if (studios.has(id) || reattach(id, null)) await refresh(id).catch(() => {});
            s = latestSuite(home, id);
            const live = studios.get(id);
            if (!s && live) return [{ id, title: live.target.title, targetKind: live.target.kind, version: 0, status: 'drafting' as const, approved: null, tasks: 0, skills: Object.keys(live.target.revisions), where: `${where}, sandboxed`, lastRun: null, updatedAt: null }];
          }
          if (!s) return [];
          const last = latestBySuite.get(id);
          return [{ id, title: s.target.title, targetKind: s.target.kind, version: s.version, status: s.status, approved: s.status === 'approved' ? null : approvedOf(id)?.version ?? null, tasks: s.tasks.length, skills: Object.keys(s.target.revisions), where: `${where}, sandboxed`, lastRun: last ? cachedRow(last) : null, updatedAt: s.createdAt }];
        }))).flat(),
        runs: runs.slice(0, 50).map(cachedRow),
      };
    },

    draftEval: async (target: EvalTarget, options?: { tasks?: number }): Promise<StudioView> => {
      if (!isRecord(target) || (target.kind !== 'skill' && target.kind !== 'workflow') || !isString(target.id)) throw new Error('A target is a skill or a workflow.');
      const tasks = isRecord(options) && options.tasks !== undefined ? options.tasks : null;
      if (tasks !== null && (typeof tasks !== 'number' || !Number.isInteger(tasks) || tasks < 1 || tasks > 12)) throw new Error('A draft has 1 to 12 tasks.');
      const r = resolve(target);
      const suiteId = suiteIdFor(r);
      // A second call while the first is still starting the agent (a window opened twice) joins it.
      const starting = opening.get(suiteId);
      if (starting) await starting.catch(() => {});
      if (studios.has(suiteId) || latestSuite(home, suiteId) || reattach(suiteId, r)) { await refresh(suiteId); return studioView(suiteId, r); }
      if (Object.keys(fixtures()).length === 0) throw new Error('No test repositories to run deep checks on.');
      const open = openStudio(suiteId, r, (workdir) => draftBrief(r, workdir, tasks));
      opening.set(suiteId, open);
      try { await open; } finally { opening.delete(suiteId); }
      await refresh(suiteId);
      return studioView(suiteId, r);
    },

    studio: async (suiteId: string): Promise<StudioView> => {
      if (!isSuiteId(suiteId)) throw new Error('Not a suite.');
      recover();
      if (!studios.has(suiteId) && !latestSuite(home, suiteId)) reattach(suiteId, null);
      await refresh(suiteId);
      return studioView(suiteId);
    },

    answerAgent: async ({ suiteId, requestId, answers }: { suiteId: string; requestId: string; answers: Answers }): Promise<StudioView> => {
      const live = studios.get(suiteId);
      if (!live) throw new Error('The agent\'s session ended. Ask again.');
      await live.backend.answer(live.sessionId, requestId, answers);
      expectReply(live);
      await refresh(suiteId);
      return studioView(suiteId);
    },

    askAgent: async ({ suiteId, message }: { suiteId: string; message: string }): Promise<StudioView> => {
      if (!isString(message) || !message.trim()) throw new Error('Say what to change.');
      const latest = latestSuite(home, suiteId);
      const live = studios.get(suiteId);
      // Its first reply didn't become a draft (a real model's JSON can break): let the person ask it to try again.
      const failed = draftErrors.get(suiteId);
      if (!latest && live && failed) {
        const state = await live.backend.read(live.sessionId).catch(() => null);
        if (state?.status === 'running' || state?.status === 'waiting') throw new Error('The agent is still working. Wait for its answer first.');
        await live.backend.send(live.sessionId, retryBrief(failed, message.trim()));
        expectReply(live);
        await refresh(suiteId);
        return studioView(suiteId);
      }
      if (!latest) throw new Error('The agent has not drafted a suite yet.');
      if (live) {
        const state = await live.backend.read(live.sessionId).catch(() => null);
        if (state && (state.status === 'idle' || state.status === 'failed')) {
          await live.backend.send(live.sessionId, briefToRevise(latest, message.trim()));
          expectReply(live);
          await refresh(suiteId);
          return studioView(suiteId);
        }
        if (state) throw new Error('The agent is still working. Wait for its answer first.');
        await closeStudio(suiteId);
      }
      const r = targetOf(latest);
      if (!r) throw new Error(`${latest.target.title} is gone, so the agent can't read it.`);
      await openStudio(suiteId, r, () => briefToRevise(latest, message.trim()), latest.judge === 'done-when');
      await refresh(suiteId);
      return studioView(suiteId);
    },

    editSuite: async ({ suiteId, version, content }: { suiteId: string; version: number; content: SuiteContent }): Promise<StudioView> => {
      const base = getSuite(suiteId, version);
      const latest = latestSuite(home, suiteId);
      if (latest && latest.version !== base.version) throw new Error(`v${version} is not the latest version (v${latest.version}); edit that one.`);
      let checked: SuiteContent;
      try { checked = checkContent(content, contextFor(base)); } catch (error) { throw new Error(error instanceof DraftError ? `That edit doesn't hold: ${error.message}` : String(error)); }
      saveContent(home, base, checked, { now: now().toISOString() });
      return studioView(suiteId);
    },

    discardDraft: async ({ suiteId, version }: { suiteId: string; version: number }): Promise<StudioView | null> => {
      const s = getSuite(suiteId, version);
      if (s.status !== 'draft') throw new Error(`v${version} is ${s.status}; only a draft can be discarded.`);
      rmSync(join(suiteDir(home, suiteId), `v${version}.json`), { force: true });
      rmSync(testPath(suiteId, version), { force: true });
      if (suiteVersions(home, suiteId).length === 0) {
        await closeStudio(suiteId);
        rmSync(suiteDir(home, suiteId), { recursive: true, force: true });
        return null;
      }
      return studioView(suiteId);
    },

    endDraft: async (suiteId: string): Promise<StudioView> => {
      await refresh(suiteId);
      await closeStudio(suiteId);
      return studioView(suiteId);
    },

    testPlan: async ({ suiteId, version }: { suiteId: string; version: number }): Promise<TestPlanView> => {
      const suite = getSuite(suiteId, version);
      const choice = chooseTrialAgent(home) ?? chooseAgent(home);
      const withRef = suite.tasks.filter((t) => t.reference).length;
      return {
        suiteId, version, host: where, agent: choice.label, model: choice.model, sandbox: sandboxLines(choice), tools: suite.limits.tools, limits: suite.limits,
        steps: [
          `Run the reference solution of ${plural(withRef, 'task')} against its code checks${suite.tasks.length > withRef ? ` (${plural(suite.tasks.length - withRef, 'task')} without one ${suite.tasks.length - withRef === 1 ? 'stays' : 'stay'} unchecked)` : ''}.`,
          `Run one trial of ${suite.tasks[0]?.id ?? 'the first task'} on ${choice.label} to measure time and cost.`,
          'Never counts towards a score.',
        ],
        blocked: !sandboxAvailable() ? NO_SANDBOX.blocked : choice.backend === 't3' ? `The references run; the trial is skipped. ${NO_TRIAL_AGENT}` : null,
      };
    },

    startTest: async ({ suiteId, version }: { suiteId: string; version: number }): Promise<StudioView> => {
      const suite = getSuite(suiteId, version);
      if (tests.has(`${suiteId}@${version}`)) throw new Error('A Test draft of this version is already running.');
      const choice = chooseTrialAgent(home) ?? chooseAgent(home);
      void runTest(suite, choice, choice.backend === 'acp' ? targetOf(suite) : null);
      return studioView(suiteId);
    },

    approvalSummary: async ({ suiteId, version }: { suiteId: string; version: number }): Promise<ApprovalSummary> => {
      const suite = getSuite(suiteId, version);
      const choice = chooseTrialAgent(home) ?? chooseAgent(home);
      const current = targetOf(suite);
      const refs = refsOf(suite);
      const test = testOf(suite);
      const revisions = Object.entries(suite.target.revisions).map(([name, drafted]) => ({ name, drafted, now: current?.revisions[name] ?? null }));
      const changed = revisions.filter((r) => r.now !== r.drafted).map((r) => r.name);
      const untested = Object.values(refs).filter((r) => r === 'untested').length;
      const failed = Object.values(refs).filter((r) => r === 'failed').length;
      // Warnings are problems; notes are what hasn't been checked yet, which you may approve without.
      const warnings = [
        ...(suite.status !== 'draft' ? [`v${version} is already ${suite.status}.`] : []),
        ...(failed ? [`${plural(failed, 'reference fix', 'reference fixes')} failed ${failed === 1 ? 'its' : 'their'} checks: the task or its checks may be wrong.`] : []),
        ...(changed.length ? [`Changed since drafting: ${changed.join(', ')}.`] : []),
        ...(!current ? [`Can't find ${suite.target.title} on ${ctx.runsOn === 'server' ? 'the team server' : HERE}.`] : []),
        ...(choice.backend === 't3' ? [NO_TRIAL_AGENT] : []),
        ...(!sandboxAvailable() ? [NO_SANDBOX.notice] : []),
      ];
      const notes = !test?.current
        ? ['Not tried yet: Test draft checks each task\'s reference fix and times one trial. Optional.']
        : untested ? [`${plural(untested, 'task')} ${untested === 1 ? 'has' : 'have'} no reference fix to check. You can approve without one.`] : [];
      return {
        suiteId, version, digest: suite.digest,
        target: { title: suite.target.title, revisions },
        where: sandboxAvailable() ? `${where}, in the sandbox` : `${where}, no sandbox: runs are refused`, sandbox: sandboxLines(choice), agent: `${choice.label}${choice.model ? ` · ${choice.model}` : ''}`,
        tools: suite.limits.tools, limits: suite.limits, passPolicy: suite.passPolicy,
        tasks: { should: suite.tasks.filter((t) => t.kind === 'should').length, shouldNot: suite.tasks.filter((t) => t.kind === 'should-not').length, refOk: Object.values(refs).filter((r) => r === 'ok').length, refUntested: untested },
        trialsPerTask: suite.trialsPerTask,
        rubric: suite.rubric.map((c) => ({ criterion: c.criterion, weight: c.weight, required: c.required })),
        checks: CODE_CHECKS.map((check) => ({ check, tasks: suite.tasks.filter((t) => t.codeChecks.includes(check)).length })).filter((c) => c.tasks > 0),
        warnings, notes,
      };
    },

    approveSuite: async ({ suiteId, version, digest }: { suiteId: string; version: number; digest: string }): Promise<StudioView> => {
      const suite = getSuite(suiteId, version);
      if (suite.status !== 'draft') throw new Error(`v${version} is ${suite.status}, not a draft.`);
      if (!isString(digest) || digest !== suite.digest) throw new Error(`v${version} changed since you read it. Read the summary again.`);
      const by = userInfo().username || 'you';
      for (const v of suiteVersions(home, suiteId)) {
        const other = readSuite(home, suiteId, v);
        if (other && v !== version && other.status === 'approved') writeSuite(home, { ...other, status: 'retired' });
      }
      writeSuite(home, { ...suite, status: 'approved', approval: { by, at: now().toISOString(), digest: suite.digest } });
      return studioView(suiteId);
    },

    startRun: async ({ suiteId, version, scope }: { suiteId: string; version: number; scope: 'one' | 'all' }): Promise<RunView> => runView(launch(getSuite(suiteId, version), scope, false)),

    run: async (runId: string): Promise<RunView> => runView(getRun(runId)),

    trial: async ({ runId, task, attempt }: { runId: string; task: string; attempt: number }): Promise<TrialView> => {
      getRun(runId);
      const t = isString(task) && isNumber(attempt) ? readTrial(runId, task, attempt) : null;
      if (!t) throw new Error(`Run ${runId} has no trial ${String(task)} #${String(attempt)} yet.`);
      return trialView(runId, t);
    },

    scores: async (target: EvalTarget): Promise<ScoreView> => {
      if (!isRecord(target) || (target.kind !== 'skill' && target.kind !== 'workflow') || !isString(target.id)) throw new Error('A target is a skill or a workflow.');
      recover();
      let resolved: Resolved | null = null;
      try { resolved = resolve(target); } catch { /* gone from this Mac: its runs still show */ }
      const title = resolved?.title ?? target.id;
      const suiteId = suiteIdFor({ kind: target.kind, title });
      const latest = latestSuite(home, suiteId);
      const series = seriesOf(suiteId);
      const points = series.map((e) => e.point);
      const { gaps, ticks } = seriesMarks(points.filter((p) => p.status !== 'errored'));
      const skills = new Set([...Object.keys(latest?.target.revisions ?? {}), ...points.flatMap((p) => Object.keys(p.revisions))]);
      return {
        target: { kind: target.kind, id: target.id, title },
        suite: latest ? { id: suiteId, version: latest.version, status: latest.status, approved: approvedOf(suiteId)?.version ?? null, passPolicy: latest.passPolicy, trials: latest.tasks.length * latest.trialsPerTask } : null,
        running: [...active.keys()].find((id) => readRun(id)?.manifest.suite.id === suiteId) ?? null,
        points, gaps, ticks,
        current: Object.fromEntries([...skills].map((name) => [name, revisionNow(name)])),
      };
    },

    evidence: async (): Promise<SkillEvidence[]> => { recover(); return evidenceOf(); },

    workTest: async (input: { skill: string; suiteId?: string }): Promise<WorkTestView> => {
      const { skill, suiteId } = workTarget(input);
      await workRefresh(suiteId);
      return workView(skill, suiteId);
    },

    draftWorkTest: async (input: { skill: string; suiteId?: string }): Promise<WorkTestView> => {
      const { skill, suiteId } = workTarget(input);
      await workRefresh(suiteId);
      // Tasks there, or an agent already on them: resume, never a second draft.
      if (latestSuite(home, suiteId) || drafting(suiteId)) return workView(skill, suiteId);
      const r = resolve({ kind: 'skill', id: skill });
      const description = ctx.scan().skills.find((s) => s.name === skill)?.description ?? '';
      // "Draft again" after a draft that didn't read: its agent is still up.
      await closeStudio(suiteId);
      draftErrors.delete(suiteId);
      const open = openStudio(suiteId, r, () => workDraftBrief({ skill, description, files: r.files.map((f) => f.rel), fixtures: fixtures() }), true);
      opening.set(suiteId, open);
      try { await open; } finally { opening.delete(suiteId); }
      await refresh(suiteId);
      return workView(skill, suiteId);
    },

    saveWorkTasks: async (input: { skill: string; suiteId?: string; tasks: WorkTaskInput[] }): Promise<WorkTestView> => {
      const { skill, suiteId } = workTarget(input);
      if (drafting(suiteId)) throw new Error('The agent is still writing the tasks. Wait for it, then edit.');
      const tasks = knownTasks(isRecord(input) ? input.tasks : undefined);
      const base = latestSuite(home, suiteId);
      let content: SuiteContent;
      try { content = workContent(tasks, base ? contextFor(base) : draftContext(resolve({ kind: 'skill', id: skill })), base); } catch (error) {
        throw new Error(error instanceof DraftError ? `Those tasks don't hold: ${error.message}` : String(error));
      }
      if (!base) {
        writeSuite(home, { ...content, id: suiteId, version: 1, parent: null, status: 'draft', approval: null, createdAt: now().toISOString(), draftedBy: null, summary: '' });
      } else if (base.digest !== suiteDigest(content)) {
        saveContent(home, base, content, { now: now().toISOString() });
      }
      return workView(skill, suiteId);
    },

    runWorkTest: async (input: { skill: string; suiteId?: string; digest: string; without?: boolean }): Promise<WorkTestView> => {
      const { skill, suiteId } = workTarget(input);
      recover();
      const suite = latestSuite(home, suiteId);
      if (!suite) throw new Error('There are no tasks to run yet. Draft them first.');
      // Run is the approval of exactly what was on screen: these tasks, this cap.
      if (!isRecord(input) || !isString(input.digest) || input.digest !== suite.digest) throw new Error('The tasks changed since you read them. Read them again, then Run.');
      if (drafting(suiteId)) throw new Error('The agent is still changing the tasks. Wait for it, then Run.');
      if (suite.status === 'retired') throw new Error(`${suiteId} v${suite.version} is retired.`);
      const why = workBlocked(suite, false);
      if (why) throw new Error(why);
      let approved = suite;
      if (suite.status === 'draft') {
        for (const v of suiteVersions(home, suiteId)) {
          const other = readSuite(home, suiteId, v);
          if (other && v !== suite.version && other.status === 'approved') writeSuite(home, { ...other, status: 'retired' });
        }
        approved = writeSuite(home, { ...suite, status: 'approved', approval: { by: userInfo().username || 'you', at: now().toISOString(), digest: suite.digest } });
      }
      launch(approved, 'all', input.without === true);
      return workView(skill, suiteId);
    },

    /** For the Overview (not on SkillerApi: the engine folds it into `overview`). */
    summary,

    /** A run's failed trials, for the agent asked to fix a skill (not on SkillerApi: proposals read it). */
    failures: (runId: string): RunFailures => {
      const run = getRun(runId);
      const suite = readSuite(home, run.manifest.suite.id, run.manifest.suite.version);
      const criterion = (id: string): string => suite?.rubric.find((c) => c.id === id)?.criterion ?? id;
      return {
        number: run.manifest.number,
        title: run.manifest.suite.title,
        skills: Object.keys(run.manifest.revisions),
        trials: trialsOf(run).filter((t) => t.outcome === 'fail').map((t) => {
          const task = suite?.tasks.find((x) => x.id === t.task);
          return {
            task: t.task, attempt: t.attempt, title: task?.title ?? t.task, prompt: task?.prompt ?? '', expected: task?.expected ?? '', reason: t.reason,
            failedChecks: t.codeChecks.filter((c) => !c.passed).map((c) => `${c.check}: ${c.detail}`),
            grades: t.grades.filter((g) => g.grader === 'model').map((g) => ({ criterion: criterion(g.criterion), score: g.score, why: g.why })),
          };
        }),
      };
    },

    reviewGrade: async ({ runId, task, attempt, criterion, verdict, note }: { runId: string; task: string; attempt: number; criterion: string; verdict: 'agree' | 'disagree'; note: string }): Promise<TrialView> => {
      getRun(runId);
      const t = isString(task) && isNumber(attempt) ? readTrial(runId, task, attempt) : null;
      if (!t) throw new Error(`Run ${runId} has no trial ${String(task)} #${String(attempt)}.`);
      if (verdict !== 'agree' && verdict !== 'disagree') throw new Error('Agree or disagree.');
      if (!t.grades.some((g) => g.grader === 'model' && g.criterion === criterion)) throw new Error(`That trial has no model grade for ${String(criterion)}.`);
      const review: GradeReview = { task, attempt, criterion, verdict, note: isString(note) ? note.trim().slice(0, 2000) : '', by: userInfo().username || 'you', at: now().toISOString() };
      const others = readReviews(runId).filter((r) => !(r.task === task && r.attempt === attempt && r.criterion === criterion));
      writeJsonAtomic(reviewsPath(runId), { reviews: [...others, review] });
      return trialView(runId, t);
    },

    markTask: async ({ suiteId, task, action }: { suiteId: string; task: string; action: 'validate' | 'regression' }): Promise<StudioView> => {
      const latest = isSuiteId(suiteId) ? latestSuite(home, suiteId) : null;
      if (!latest) throw new Error(`No suite ${String(suiteId)}.`);
      const t = latest.tasks.find((x) => x.id === task);
      if (!t) throw new Error(`${suiteId} v${latest.version} has no task ${String(task)}.`);
      if (action === 'regression') {
        if (!t.validated) throw new Error(`Validate ${task} before moving it to regression.`);
        const reliable = [...seriesOf(suiteId)].reverse().find((e) => e.point.status === 'complete' && e.trials.some((x) => x.task === task));
        const tally = reliable ? taskTallies(reliable.trials).find((x) => x.task === task) : undefined;
        if (!tally || tally.ran < K_RELIABLE || tally.passed !== tally.ran || tally.errored) throw new Error(`${task} doesn't pass reliably yet: ${tally ? `${tally.passed} of ${tally.ran}` : 'no'} trials passed in its last complete run.`);
      } else if (action !== 'validate') throw new Error('Validate, or move to regression.');
      const change = (x: EvalTask): EvalTask => (x.id !== task ? x : action === 'validate' ? { ...x, validated: true } : { ...x, class: 'regression' });
      saveContent(home, latest, { ...latest, tasks: latest.tasks.map(change) }, { now: now().toISOString() });
      return studioView(suiteId);
    },

    addFailureAsTask: async ({ runId, task, attempt }: { runId: string; task: string; attempt: number }): Promise<StudioView> => {
      const run = getRun(runId);
      const t = isString(task) && isNumber(attempt) ? readTrial(runId, task, attempt) : null;
      if (!t || t.outcome !== 'fail') throw new Error('Only a failed trial can become a task.');
      const suiteId = run.manifest.suite.id;
      const latest = latestSuite(home, suiteId);
      const from = readSuite(home, suiteId, run.manifest.suite.version)?.tasks.find((x) => x.id === task) ?? latest?.tasks.find((x) => x.id === task);
      if (!latest || !from) throw new Error(`${task} is gone from ${suiteId}.`);
      const base = `${task}-run-${run.manifest.number}-${attempt}`.slice(0, 60);
      if (latest.tasks.some((x) => x.id === base)) throw new Error(`${base} is already in the suite.`);
      const failed = t.codeChecks.filter((c) => !c.passed).map((c) => `${c.check} (${c.detail})`);
      const added: EvalTask = {
        ...from, id: base, title: `${from.title} (failure from run #${run.manifest.number})`,
        expected: [from.expected, `Run #${run.manifest.number} trial ${attempt} failed here: ${t.reason ?? 'no reason given'}${failed.length ? `; checks: ${failed.join('; ')}` : ''}.`].filter(Boolean).join(' '),
        origin: 'from-failure', class: 'capability', validated: false,
      };
      saveContent(home, latest, { ...latest, tasks: [...latest.tasks, added] }, { now: now().toISOString() });
      return studioView(suiteId);
    },

    thresholds: async (suiteId: string): Promise<ThresholdsView> => thresholdsOf(knownSuite(suiteId)),

    setThresholds: async (input: { suiteId: string } & Partial<ThresholdValues>): Promise<ThresholdsView> => {
      if (!isRecord(input)) throw new Error('Thresholds are an object.');
      const suiteId = knownSuite(input.suiteId);
      const values = checkThresholds(input, thresholdsOf(suiteId));
      writeJsonAtomic(thresholdsPath(suiteId), { ...values, proposedBy: 'you', updatedAt: now().toISOString() } satisfies Thresholds);
      return thresholdsOf(suiteId);
    },

    markBaseline: async ({ suiteId, runId }: { suiteId: string; runId: string | null }): Promise<RunCompare> => {
      const id = knownSuite(suiteId);
      if (runId === null) rmSync(baselinePath(id), { force: true });
      else {
        const entry = isString(runId) ? measuredOf(id).find((e) => e.metrics.run === runId) : undefined;
        if (!entry) throw new Error(`${String(runId)} is not a finished run of ${id}.`);
        if (!entry.metrics.counts) throw new Error(`Run #${entry.metrics.number} is ${entry.metrics.status === 'complete' ? 'a one-trial run' : entry.metrics.status}: only a complete run can be the baseline.`);
        writeJsonAtomic(baselinePath(id), { run: runId, at: now().toISOString() });
      }
      return compareOf(id, undefined, undefined);
    },

    compareRuns: async ({ suiteId, before, after }: { suiteId: string; before?: string; after?: string }): Promise<RunCompare> => {
      recover();
      return compareOf(knownSuite(suiteId), before, after);
    },

    cancelRun: async (runId: string): Promise<RunView> => {
      const going = active.get(runId);
      if (going) {
        going.controller.abort();
        await Promise.race([going.done, new Promise((resolve) => { setTimeout(resolve, 15_000).unref(); })]);
      }
      return runView(getRun(runId));
    },

    /** Stops every agent session and run this engine started (app quit, tests). */
    close: async (): Promise<void> => {
      await Promise.allSettled([...studios.keys()].map((id) => closeStudio(id)));
      for (const a of active.values()) a.controller.abort('quit');
      await Promise.all([...active.values()].map((a) => a.done));
    },
  };

  async function closeStudio(suiteId: string): Promise<void> {
    const live = studios.get(suiteId);
    if (!live) return;
    live.closed = true;
    if (live.timer) { clearTimeout(live.timer); live.timer = null; }
    // Each step runs even when one before it fails: the proxy and the work folder never outlive the session.
    try {
      await watch(live, true).catch(() => {});
      studios.delete(suiteId);
      agentStates.delete(suiteId);
      await live.backend.close().catch(() => {});
    } finally {
      await live.closeProxy().catch(() => {});
      rmSync(live.workdir, { recursive: true, force: true });
    }
  }
}
