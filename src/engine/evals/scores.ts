// Scores over time (docs/product/plan.md sections 2, 3c and 4): a ScorePoint per run, the cohort it belongs to,
// gaps where the cohort changes, ticks where a skill changed revision, the compare with the previous comparable run,
// and each skill's evidence. Pure: runs, suites and trials in, plain values out. No disk, no clock.
//
// The rules, each kept in one place here:
// - Completion = trials passing every code check ÷ trials that ran. Errored trials are counted apart: never dropped,
//   never failures.
// - Rubric = the suite's weighted average over the known criterion grades, 0–100, with graded, ungraded and unknown
//   trial counts. A required criterion graded unknown makes the point incomplete, and then it never says pass.
// - pass@3 and pass^3 from each task's trials (the unbiased estimators, over tasks with at least 3 that ran).
// - Cohort = suite version + task set + backend + model + harness + graders, and "without the skill" for a run
//   without it: such a run is a baseline, never evidence about the skill, so it has no verdict.
// - A verdict (pass or fail against the suite's pass policy) only for a complete run of every task. Partial,
//   errored, one-trial and incomplete runs say why they can't, and never count as passing evidence.
import { createHash } from 'node:crypto';
import type { EvalSuite, EvidenceState, Run, ScorePoint, Trial } from '../model.ts';
import type { Comparison, CriterionScore, ScoreGap, ScoreTick, TaskTally } from '../types.ts';

const K = 3;

/** A trial that ran to an outcome: passed or failed. Errored, cancelled, queued and running trials didn't. */
export const ran = (t: Trial): boolean => t.outcome === 'pass' || t.outcome === 'fail';
/** Passed every code check. A trial stopped at a limit fails even with no failed check. */
const passed = (t: Trial): boolean => t.outcome === 'pass' && t.codeChecks.every((c) => c.passed);
/** Stopped at a time or spend limit: a failed trial with no failed check and no done-when judge saying "not done", or one whose reason says so. */
const stopped = (t: Trial): boolean => t.outcome === 'fail'
  && (/^Went past the /.test(t.reason ?? '') || (t.codeChecks.every((c) => c.passed) && !t.grades.some((g) => g.criterion === 'done-when')));
/**
 * Did the work: ran to the end and passed every code check but QA proof, which has its own row on Before / after.
 * For a should-not task, the same checks say the agent declined (left the trap alone).
 */
export const workDone = (t: Trial): boolean => ran(t) && !stopped(t) && t.codeChecks.every((c) => c.passed || c.check === 'qa-proof');

const choose = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};

/** pass@k and pass^k averaged over the tasks with at least k trials that ran; null when no task has. */
function passK(trials: Trial[], k = K): { passAt: number | null; passHat: number | null; tasks: number } {
  const byTask = new Map<string, { n: number; c: number }>();
  for (const t of trials.filter(ran)) {
    const s = byTask.get(t.task) ?? { n: 0, c: 0 };
    s.n += 1;
    if (passed(t)) s.c += 1;
    byTask.set(t.task, s);
  }
  const eligible = [...byTask.values()].filter((s) => s.n >= k);
  if (!eligible.length) return { passAt: null, passHat: null, tasks: 0 };
  const at = eligible.reduce((sum, s) => sum + (1 - choose(s.n - s.c, k) / choose(s.n, k)), 0) / eligible.length;
  const hat = eligible.reduce((sum, s) => sum + choose(s.c, k) / choose(s.n, k), 0) / eligible.length;
  return { passAt: at, passHat: hat, tasks: eligible.length };
}

/** The rubric over the trials that ran: weighted average of known grades, and how many trials were graded. */
function rubricOf(suite: Pick<EvalSuite, 'rubric'> | null, trials: Trial[]): ScorePoint['rubric'] {
  const out = { score: null as number | null, graded: 0, ungraded: 0, unknown: 0, incomplete: false };
  const criteria = suite?.rubric ?? [];
  if (!criteria.length) return out;
  let num = 0;
  let den = 0;
  for (const t of trials.filter(ran)) {
    const model = t.grades.filter((g) => g.grader === 'model');
    if (!model.length) { out.ungraded += 1; continue; }
    let unknown = false;
    for (const c of criteria) {
      const g = model.find((x) => x.criterion === c.id);
      if (!g || g.score === 'unknown') {
        unknown = true;
        if (c.required) out.incomplete = true;
        continue;
      }
      num += c.weight * (g.score / 4);
      den += c.weight;
    }
    if (unknown) out.unknown += 1; else out.graded += 1;
  }
  out.score = den > 0 ? Math.round((100 * num) / den) : null;
  return out;
}

/** A criterion is met in a trial when the judge scored it 3 or 4 of 4, the bar Before / after's required criteria use. */
const MET_AT = 3;

/**
 * Each rubric criterion over the trials that ran, in the suite's order: in how many trials the judge scored it, how
 * many of those met it, and its average score of 4. `unknown` counts trials where the judge couldn't tell; those are
 * left out of the average. The average is null when no trial has a score for it.
 */
export function criterionScores(suite: Pick<EvalSuite, 'rubric'> | null, trials: Trial[]): CriterionScore[] {
  return (suite?.rubric ?? []).map((c) => {
    const grades = trials.filter(ran).flatMap((t) => t.grades.filter((g) => g.grader === 'model' && g.criterion === c.id));
    const scores = grades.flatMap((g) => (typeof g.score === 'number' ? [g.score] : []));
    return {
      id: c.id, criterion: c.criterion, required: c.required, weight: c.weight,
      scored: scores.length, met: scores.filter((x) => x >= MET_AT).length, unknown: grades.length - scores.length,
      average: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
    };
  });
}

/** The cohort a run belongs to, as one comparable string. Runs compare only within one cohort. */
function cohortOf(run: Run): string {
  const m = run.manifest;
  const tasks = [...new Set(m.scheduled.map((s) => s.task))].sort();
  const taskSet = createHash('sha256').update(tasks.join('\n')).digest('hex').slice(0, 8);
  return [`${m.suite.id} v${m.suite.version}`, `${tasks.length} tasks ${taskSet}`, m.backend, m.model ?? 'default model', m.harness, m.graders, ...(m.without ? [WITHOUT] : [])].join(' · ');
}

const WITHOUT = 'without the skill';
const COHORT_PARTS = ['suite', 'task set', 'backend', 'model', 'harness', 'graders', 'mode'] as const;

/** What changed between two cohorts, in words: "suite v2", "model a → b". */
export function cohortChange(before: string, after: string): string {
  const a = before.split(' · ');
  const b = after.split(' · ');
  const changes: string[] = [];
  COHORT_PARTS.forEach((part, i) => {
    if (a[i] === b[i]) return;
    if (part === 'suite') changes.push((b[i] ?? '').replace(/^.* (v\d+)$/, 'suite $1'));
    else if (part === 'task set') changes.push('task set');
    else if (part === 'mode') changes.push(b[i] === WITHOUT ? WITHOUT : 'with the skill');
    else changes.push(`${part} ${a[i] ?? '?'} → ${b[i] ?? '?'}`);
  });
  return changes.join(' · ') || 'cohort';
}

/** One run's point. `suite` is the version it ran (null when that version is gone); `trials` are its trial files. */
export function scorePoint(run: Run, suite: EvalSuite | null, trials: Trial[]): ScorePoint {
  const m = run.manifest;
  const ranTrials = trials.filter(ran);
  const completion = {
    passed: ranTrials.filter(passed).length,
    ran: ranTrials.length,
    errored: trials.filter((t) => t.outcome === 'errored').length,
    scheduled: m.scheduled.length,
  };
  const rubric = rubricOf(suite, trials);
  const k = passK(trials);
  const status: ScorePoint['status'] = run.status === 'complete' && completion.ran > 0 ? 'complete' : run.status === 'complete' || run.status === 'errored' ? 'errored' : 'partial';
  const policy = suite?.passPolicy.completionAtLeast ?? null;
  const meets = policy !== null && completion.ran > 0 && completion.passed / completion.ran >= policy;
  let verdict: ScorePoint['verdict'] = null;
  let why: string | null = null;
  if (status === 'partial') why = run.status === 'interrupted' ? 'A partial run: it never counts as passing evidence.' : 'Still running.';
  else if (status === 'errored') why = 'Every trial errored: nothing ran to an outcome.';
  else if (m.scope === 'one') why = 'A one-trial run: a smoke test, not evidence.';
  else if (m.without) why = 'A run without the skill: a baseline, not evidence about it.';
  else if (policy === null) why = `${m.suite.id} v${m.suite.version} is gone, so its pass policy is unknown.`;
  else if (completion.ran * 2 < completion.scheduled) why = `Only ${completion.ran} of ${completion.scheduled} trials ran: too few to judge.`;
  else if (rubric.incomplete && meets) why = 'Rubric incomplete: a required criterion is unknown.';
  else verdict = meets ? 'pass' : 'fail';
  return {
    run: m.id, number: m.number, date: m.createdAt, status,
    suite: { id: m.suite.id, version: m.suite.version },
    completion, rubric,
    passAt3: k.passAt, passHat3: k.passHat,
    cohort: cohortOf(run),
    verdict, why,
    ...(m.scope === 'one' ? { smoke: true as const } : {}),
    ...(m.without ? { without: true as const } : {}),
    revisions: m.revisions,
  };
}

/** Runs with the skill and runs without it are two series: each compares only with its own. */
const sameMode = (a: Pick<ScorePoint, 'without'>, b: Pick<ScorePoint, 'without'>): boolean => (a.without === true) === (b.without === true);

/**
 * Gaps where the cohort changes and ticks where a skill changed revision, over points oldest first. A point is set
 * against the point before it in the same mode (with or without the skill), so switching modes is never a gap.
 */
export function seriesMarks(points: ScorePoint[]): { gaps: ScoreGap[]; ticks: ScoreTick[] } {
  const gaps: ScoreGap[] = [];
  const ticks: ScoreTick[] = [];
  for (let i = 1; i < points.length; i++) {
    const cur = points[i];
    const prev = cur ? points.slice(0, i).findLast((p) => sameMode(p, cur)) : undefined;
    if (!prev || !cur) continue;
    if (prev.cohort !== cur.cohort) gaps.push({ before: cur.run, label: cohortChange(prev.cohort, cur.cohort) });
    for (const [skill, to] of Object.entries(cur.revisions)) {
      const from = prev.revisions[skill];
      if (from !== undefined && from !== to) ticks.push({ run: cur.run, skill, from, to });
    }
  }
  return { gaps, ticks };
}

/** Per task: trials that passed, ran and errored. */
export function taskTallies(trials: Trial[]): TaskTally[] {
  const out = new Map<string, TaskTally>();
  for (const t of trials) {
    const s = out.get(t.task) ?? { task: t.task, passed: 0, ran: 0, errored: 0 };
    if (ran(t)) s.ran += 1;
    if (passed(t)) s.passed += 1;
    if (t.outcome === 'errored') s.errored += 1;
    out.set(t.task, s);
  }
  return [...out.values()];
}

/** A task passes in a run when more than half its trials that ran passed. Flipped: that changed since the compare. */
export const taskPasses = (t: Pick<TaskTally, 'passed' | 'ran'>): boolean => t.ran > 0 && t.passed * 2 > t.ran;

/**
 * Compares a run with the previous comparable one: the latest earlier complete run in the same cohort, never a one-trial
 * smoke test (partial runs compare against it too, and say so). Otherwise it says why the runs aren't directly comparable.
 * Only runs of the same mode count: a run without the skill is never set against one with it, nor the other way.
 */
export function compareWith(point: ScorePoint, trials: Trial[], earlier: { point: ScorePoint; trials: Trial[] }[]): Comparison {
  const before = earlier.filter((e) => sameMode(e.point, point) && (e.point.date < point.date || (e.point.date === point.date && e.point.number < point.number)))
    .sort((a, b) => b.point.number - a.point.number);
  const same = before.find((e) => e.point.cohort === point.cohort && e.point.status === 'complete' && !e.point.smoke);
  if (!same) {
    const last = before.find((e) => e.point.status !== 'errored');
    if (!last) return { comparable: false, reason: 'Not directly comparable: no earlier run of this suite.', first: true };
    const sameCohort = last.point.cohort === point.cohort;
    return {
      comparable: false,
      first: false,
      reason: sameCohort
        ? `Not directly comparable: the earlier runs in this cohort are partial (run #${last.point.number}).`
        : `Not directly comparable: run #${last.point.number} is a different cohort (${cohortChange(last.point.cohort, point.cohort)}).`,
    };
  }
  const skills = [...new Set([...Object.keys(point.revisions), ...Object.keys(same.point.revisions)])].sort();
  const changed = skills.filter((s) => point.revisions[s] !== same.point.revisions[s]).map((s) => ({ skill: s, from: same.point.revisions[s] ?? null, to: point.revisions[s] ?? null }));
  const was = new Map(taskTallies(same.trials).map((t) => [t.task, t]));
  const flipped = taskTallies(trials).flatMap((now) => {
    const w = was.get(now.task);
    if (!w || now.ran === 0 || w.ran === 0 || taskPasses(now) === taskPasses(w)) return [];
    return [{ task: now.task, was: w, now, to: taskPasses(now) ? 'pass' as const : 'fail' as const }];
  });
  return {
    comparable: true,
    with: { run: same.point.run, number: same.point.number, status: same.point.status },
    changed, was: { completion: same.point.completion, rubric: same.point.rubric }, flipped,
  };
}

/**
 * Why a run that can't be compared starts a new baseline, in two or three words: "tasks changed", "agent changed",
 * "last run stopped early". Null for a comparable run or a first one. The result page and the skill's work test both
 * say it, so they never disagree.
 */
export function baselineWhy(c: Comparison | null): string | null {
  if (!c || c.comparable || c.first) return null;
  const cohort = /different cohort \((.*)\)\.?$/.exec(c.reason)?.[1];
  if (cohort === undefined) return 'last run stopped early';
  if (/suite v\d+|task set/.test(cohort)) return 'tasks changed';
  if (/^model |· model /.test(cohort)) return 'model changed';
  if (/backend|harness/.test(cohort)) return 'agent changed';
  if (/graders/.test(cohort)) return 'grading changed';
  return 'setup changed';
}

/** One suite's evidence about one skill. */
type SuiteEvidenceInput = { point: ScorePoint | null; skill: string; current: string | null };

/**
 * A suite's evidence about a skill: untested until a run gives a verdict; stale when that run tested an older
 * revision of the skill than the one on disk now; else the verdict. `point` is the latest run with a verdict.
 */
export function suiteEvidence({ point, skill, current }: SuiteEvidenceInput): EvidenceState {
  if (!point || point.verdict === null) return 'untested';
  if (current === null || point.revisions[skill] !== current) return 'stale';
  return point.verdict;
}

/** Several suites' evidence about one skill, as one state to count: fail, then stale, then pass, then untested. */
export function combineEvidence(states: EvidenceState[]): EvidenceState {
  for (const s of ['fail', 'stale', 'pass'] as const) if (states.includes(s)) return s;
  return 'untested';
}
