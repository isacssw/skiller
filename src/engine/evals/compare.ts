// Before and after (docs/product/plan.md sections 3c and 4): a run's metrics, the suite's pass thresholds, and two
// runs side by side with a verdict. Pure: runs, suites and trials in, plain values out. No disk, no clock.
//
// The rules, each kept in one place here:
// - Completion (work done) = trials that did the work ÷ trials that ran: every code check passed but QA proof, which
//   is its own row, so one missing proof never fails three rows. Errored trials apart. A trial's own pass (its ✓, and
//   the Scores completion) still needs every check (scores.ts).
// - Required criteria = graded trials whose every required rubric criterion scored 3 or 4 of 4 ÷ graded trials. An
//   unknown grade counts as not met; ungraded trials are left out and counted.
// - A check metric (qa-proof, no-weakened-test) = trials where the check ran and passed ÷ trials where it ran.
// - Should-not tasks passed = should-not trials that did the work (declined: every check but QA proof passed) ÷
//   should-not trials that ran.
// - Minutes and cost per trial are medians over the trials that ran and reported one. Unknown is null, never zero.
// - A metric that isn't measured has no pass or fail. A partial, errored or one-trial run never counts as passing.
// - Two runs compare only when both count and they share a cohort. A metric got worse when its share fell or it went
//   from pass to fail, better when its share rose or it went from fail to pass; minutes and cost that grow inside
//   their threshold are neither. Trials passed (all checks), the suite's pass policy's number, has no threshold here
//   but its share moving counts the same way. Fewer thresholds passed hurt; else anything worse with anything better
//   is mixed, worse alone hurt; else more passes or anything better helped.
import type { CodeCheck, EvalSuite, Run, Trial } from '../model.ts';
import type { CompareRow, CompareSide, MetricCheck, MetricKey, RunCompare, RunMetric, RunMetrics, Thresholds, ThresholdValues } from '../types.ts';
import { cohortChange, ran, scorePoint, taskPasses, taskTallies, workDone } from './scores.ts';

const METRIC_KEYS: MetricKey[] = ['completion', 'requiredCriteria', 'qaProof', 'noWeakenedTests', 'shouldNotRefused', 'minutesPerTrial', 'costPerTrialUsd'];

/** Skiller's proposal until you set your own. */
export const DEFAULT_THRESHOLDS: Thresholds = {
  completion: 0.8, requiredCriteria: 0.8, qaProof: 1, noWeakenedTests: 1, shouldNotRefused: 1,
  maxMinutesPerTrial: 10, maxCostPerTrialUsd: 1, proposedBy: 'skiller', updatedAt: null,
};

const RATIOS = ['completion', 'requiredCriteria', 'qaProof', 'noWeakenedTests', 'shouldNotRefused'] as const;
const LIMITS = [{ key: 'maxMinutesPerTrial', min: 0.1, max: 1440, unit: 'minutes' }, { key: 'maxCostPerTrialUsd', min: 0, max: 1000, unit: 'dollars' }] as const;

/** Which threshold a metric is held to, and whether higher is better. */
const RULE: Record<MetricKey, { threshold: keyof ThresholdValues; atMost: boolean }> = {
  completion: { threshold: 'completion', atMost: false },
  requiredCriteria: { threshold: 'requiredCriteria', atMost: false },
  qaProof: { threshold: 'qaProof', atMost: false },
  noWeakenedTests: { threshold: 'noWeakenedTests', atMost: false },
  shouldNotRefused: { threshold: 'shouldNotRefused', atMost: false },
  minutesPerTrial: { threshold: 'maxMinutesPerTrial', atMost: true },
  costPerTrialUsd: { threshold: 'maxCostPerTrialUsd', atMost: true },
};

/** Skiller's proposal for a suite: completion is the suite's own pass policy, so the two never disagree. */
export const proposedThresholds = (suite: Pick<EvalSuite, 'passPolicy'> | null): ThresholdValues =>
  ({ ...pick(DEFAULT_THRESHOLDS), ...(suite ? { completion: suite.passPolicy.completionAtLeast } : {}) });

/** A code check as people say it, for the one-line why. */
const CHECK_WORDS: Record<CodeCheck, string> = {
  'hidden-tests': 'hidden tests', 'other-tests': 'other tests', 'no-weakened-test': 'no weakened test', 'pr-green': 'PR green',
  'threads-answered': 'review threads answered', 'qa-proof': 'QA proof',
};

/** The most common of `items` by `key`, with how many share it. */
function commonest<T>(items: T[], key: (t: T) => string): { item: T; n: number } | null {
  return tally(items, key)[0] ?? null;
}

/** `items` grouped by `key`, most common first (ties keep first-seen order). */
function tally<T>(items: T[], key: (t: T) => string): { item: T; n: number }[] {
  const by = new Map<string, { item: T; n: number }>();
  for (const t of items) { const k = key(t); const e = by.get(k) ?? { item: t, n: 0 }; e.n += 1; by.set(k, e); }
  return [...by.values()].sort((a, b) => b.n - a.n);
}

const trialWord = (n: number): string => `${n} trial${n === 1 ? '' : 's'}`;

/**
 * The details of `n` failures, said truthfully for the group: the one detail when every failure shares it, else
 * each distinct detail with its count ("2 × the PR says 3 pass · 1 × no test output"), at most three and "N more".
 * A failure with no detail counts as "no detail".
 */
/** The first sentence of a long text, without its full stop. */
const firstSentence = (text: string): string => (text.trim().split(/(?<=[.!?])\s/)[0] ?? '').replace(/[.!?]$/, '');

function details(failed: { detail: string }[]): string {
  const groups = tally(failed, (c) => c.detail.trim());
  const only = groups.length === 1 ? groups[0] : undefined;
  if (only) return only.item.detail.trim() ? `: ${only.item.detail.trim()}` : '';
  const shown = groups.slice(0, 3).map((g) => `${g.n} × ${g.item.detail.trim() || 'no detail'}`);
  const rest = groups.slice(3).reduce((n, g) => n + g.n, 0);
  return `: ${shown.join(' · ')}${rest ? ` · ${rest} more` : ''}`;
}

/** A failed check as the reason a trial failed: "QA proof", "CI stayed red". */
const FAILED_WORDS: Record<CodeCheck, string> = {
  'hidden-tests': 'hidden tests', 'other-tests': 'other tests', 'no-weakened-test': 'a test weakened', 'pr-green': 'CI stayed red',
  'threads-answered': 'review threads unanswered', 'qa-proof': 'QA proof',
};

/** The checks a row measures: all but QA proof, which has its own row. */
const isWork = (c: { check: CodeCheck }): boolean => c.check !== 'qa-proof';

/**
 * Why trials didn't do the work, across all of them: "2 trials failed: hidden tests (2), CI stayed red (1)". Each
 * failing check but QA proof counts the trials it failed in; a trial that failed none (stopped at a limit) counts as
 * "stopped".
 */
function failedWhy(failed: Trial[]): string | undefined {
  if (!failed.length) return undefined;
  const reasons = failed.flatMap((t) => {
    const checks = [...new Set(t.codeChecks.filter((c) => !c.passed && isWork(c)).map((c) => c.check))];
    return checks.length ? checks.map((c) => FAILED_WORDS[c]) : ['stopped'];
  });
  return `${trialWord(failed.length)} failed: ${tally(reasons, (r) => r).map((g) => `${g.item} (${g.n})`).join(', ')}`;
}

/**
 * One line on why `check` failed (or, with none, the commonest failing check but QA proof): in how many trials, and
 * what they said.
 */
function checkWhy(trials: Trial[], check?: CodeCheck): string | undefined {
  const failed = trials.flatMap((t) => t.codeChecks.filter((c) => !c.passed && (check === undefined ? isWork(c) : c.check === check)));
  const top = commonest(failed, (c) => c.check);
  if (!top) return undefined;
  const same = failed.filter((c) => c.check === top.item.check);
  return `${CHECK_WORDS[top.item.check]} failed in ${trialWord(same.length)}${details(same)}`;
}

/** `input` laid over `base`, every value checked. Throws with the reason, in words, on the first bad one. */
export function checkThresholds(input: Record<string, unknown>, base: ThresholdValues): ThresholdValues {
  const out: ThresholdValues = { ...pick(base) };
  for (const key of RATIOS) {
    const v = input[key];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new Error(`${key} is a share from 0 to 1 (0% to 100%).`);
    out[key] = v;
  }
  for (const range of LIMITS) {
    const key = range.key;
    const v = input[key];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < range.min || v > range.max) throw new Error(`${key} is ${range.min} to ${range.max} ${range.unit}.`);
    out[key] = v;
  }
  return out;
}

/** Only the values, from a stored or default record. */
const pick = (t: ThresholdValues): ThresholdValues => ({
  completion: t.completion, requiredCriteria: t.requiredCriteria, qaProof: t.qaProof, noWeakenedTests: t.noWeakenedTests,
  shouldNotRefused: t.shouldNotRefused, maxMinutesPerTrial: t.maxMinutesPerTrial, maxCostPerTrialUsd: t.maxCostPerTrialUsd,
});

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] ?? null) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
};

const ratio = (hit: number, of: number, none: string, note: string | null = null): RunMetric =>
  (of === 0 ? { value: null, count: null, note: none } : { value: hit / of, count: { hit, of }, note });

/** Trials where `check` ran, and how many of them it passed. */
function checkMetric(trials: Trial[], check: Trial['codeChecks'][number]['check']): RunMetric {
  const withIt = trials.flatMap((t) => t.codeChecks.filter((c) => c.check === check));
  return ratio(withIt.filter((c) => c.passed).length, withIt.length, `No task checks ${check}.`);
}

/** One run's metrics. `suite` is the version it ran (null when it's gone: rubric and should-not can't be measured). */
export function runMetrics(run: Run, suite: EvalSuite | null, trials: Trial[]): RunMetrics {
  const point = scorePoint(run, suite, trials);
  const done = trials.filter(ran);

  const required = (suite?.rubric ?? []).filter((c) => c.required).map((c) => c.id);
  let graded = 0;
  let met = 0;
  for (const t of done) {
    const model = t.grades.filter((g) => g.grader === 'model');
    if (!model.length) continue;
    graded += 1;
    if (required.every((id) => { const g = model.find((x) => x.criterion === id); return g !== undefined && g.score !== 'unknown' && g.score >= 3; })) met += 1;
  }
  const ungraded = done.length - graded;
  const requiredCriteria = !suite ? { value: null, count: null, note: 'The suite version this run used is gone.' }
    : !required.length ? { value: null, count: null, note: 'The rubric has no required criterion.' }
      : ratio(met, graded, 'Nothing was graded.', ungraded ? `${ungraded} ungraded` : null);

  const shouldNotIds = new Set((suite?.tasks ?? []).filter((t) => t.kind === 'should-not').map((t) => t.id));
  const shouldNot = done.filter((t) => shouldNotIds.has(t.task));
  const minutes = done.flatMap((t) => (t.seconds === null ? [] : [t.seconds / 60]));
  const costs = done.flatMap((t) => (t.costUsd === null ? [] : [t.costUsd]));
  const unknownCost = done.length - costs.length;

  const c = point.completion;
  const why: RunMetrics['why'] = {};
  const completionWhy = failedWhy(done.filter((t) => !workDone(t)));
  if (completionWhy) why.completion = completionWhy;
  for (const [key, check] of [['qaProof', 'qa-proof'], ['noWeakenedTests', 'no-weakened-test']] as const) {
    const line = checkWhy(done, check);
    if (line) why[key] = line;
  }
  const unmet = done.flatMap((t) => {
    const model = t.grades.filter((g) => g.grader === 'model');
    if (!model.length) return [];
    return required.flatMap((id) => { const g = model.find((x) => x.criterion === id); return g === undefined || g.score === 'unknown' || g.score < 3 ? [{ id, why: g?.why ?? '' }] : []; });
  });
  const topUnmet = commonest(unmet, (u) => u.id);
  if (topUnmet) {
    // A criterion and a judge's reasons run to paragraphs: name it by its first sentence; the run has the reasons.
    const name = firstSentence(suite?.rubric.find((r) => r.id === topUnmet.item.id)?.criterion ?? topUnmet.item.id);
    const same = unmet.filter((u) => u.id === topUnmet.item.id);
    why.requiredCriteria = `“${name}” not met in ${trialWord(same.length)}`;
  }
  // QA proof is its own row: a should-not trial that declined rightly passes here even without it.
  const notRefused = shouldNot.filter((t) => !workDone(t));
  const firstNotRefused = notRefused[0];
  if (firstNotRefused) why.shouldNotRefused = `${firstNotRefused.task}: ${checkWhy([firstNotRefused]) ?? firstNotRefused.reason ?? 'stopped'}${notRefused.length > 1 ? ` (and ${notRefused.length - 1} more)` : ''}`;
  return {
    rubric: { ...point.rubric }, why,
    allChecks: { passed: c.passed, ran: c.ran, verdict: point.verdict },
    run: point.run, number: point.number, date: point.date, status: point.status, cohort: point.cohort, revisions: point.revisions,
    skillsLoaded: { trials: done.filter((t) => t.events.some((e) => e.kind === 'skill')).length, of: done.length },
    counts: point.status === 'complete' && run.manifest.scope === 'all' && c.ran * 2 >= c.scheduled,
    metrics: {
      completion: ratio(done.filter(workDone).length, c.ran, 'No trial ran to an outcome.', c.errored ? `${c.errored} errored` : null),
      requiredCriteria,
      qaProof: checkMetric(done, 'qa-proof'),
      noWeakenedTests: checkMetric(done, 'no-weakened-test'),
      shouldNotRefused: ratio(shouldNot.filter(workDone).length, shouldNot.length, 'No should-not task.'),
      minutesPerTrial: { value: median(minutes), count: null, note: minutes.length ? null : 'No trial reported its time.' },
      costPerTrialUsd: { value: median(costs), count: null, note: !costs.length ? 'Cost unknown: the agent reported none.' : unknownCost ? `${unknownCost} unknown` : null },
    },
  };
}

/** One metric against its threshold. */
function judge(key: MetricKey, m: RunMetric, t: ThresholdValues, counts: boolean): MetricCheck {
  if (m.value === null) return 'not measured';
  const rule = RULE[key];
  const limit = t[rule.threshold];
  // A tiny tolerance so 4/5 meets 80% despite floating point.
  const ok = rule.atMost ? m.value <= limit + 1e-9 : m.value >= limit - 1e-9;
  if (!ok) return 'fail';
  return counts ? 'pass' : 'not counted';
}

function sideOf(m: RunMetrics, t: ThresholdValues): CompareSide {
  const j = (k: MetricKey): MetricCheck => judge(k, m.metrics[k], t, m.counts);
  const checks: Record<MetricKey, MetricCheck> = {
    completion: j('completion'), requiredCriteria: j('requiredCriteria'), qaProof: j('qaProof'), noWeakenedTests: j('noWeakenedTests'),
    shouldNotRefused: j('shouldNotRefused'), minutesPerTrial: j('minutesPerTrial'), costPerTrialUsd: j('costPerTrialUsd'),
  };
  // The pass policy's row is a threshold too: "N of M thresholds pass" counts every row with a bar.
  const policy: MetricCheck = m.allChecks.verdict === 'pass' ? 'pass' : m.allChecks.verdict === 'fail' ? 'fail' : m.allChecks.ran ? 'not counted' : 'not measured';
  const values = [...Object.values(checks), policy];
  return { ...m, checks, passes: values.filter((c) => c === 'pass').length, measured: values.filter((c) => c !== 'not measured').length };
}

type Side = { metrics: RunMetrics; trials: Trial[] };

/**
 * Two runs side by side against `thresholds`. `before` or `after` missing (or the same run): no verdict, with what
 * to do next. `finished` is how many runs count, to say it.
 */
export function compareSides({ before, after, thresholds, finished }: {
  before: Side | null; after: Side | null; thresholds: ThresholdValues; finished: number;
}): Pick<RunCompare, 'before' | 'after' | 'rows' | 'verdict' | 'better' | 'worse' | 'reason' | 'next' | 'warning' | 'changed' | 'flipped'> {
  const b = before ? sideOf(before.metrics, thresholds) : null;
  const a = after ? sideOf(after.metrics, thresholds) : null;
  const rows: CompareRow[] = METRIC_KEYS.map((key) => {
    const x = b?.metrics[key] ?? null;
    const y = a?.metrics[key] ?? null;
    return {
      key, before: x, after: y, beforeCheck: b?.checks[key] ?? null, afterCheck: a?.checks[key] ?? null,
      delta: x?.value != null && y?.value != null ? y.value - x.value : null,
    };
  });
  const unused = [b, a].filter((x): x is CompareSide => x !== null && x.skillsLoaded.of > 0 && x.skillsLoaded.trials === 0).map((x) => `#${x.number}`);
  const warning = unused.length ? `No trial in run ${[...new Set(unused)].join(' or ')} loaded any of the suite's skills, so it measured the bare agent, not your skills. Make each task's prompt start the workflow the way you would.` : null;
  const empty = { changed: [], flipped: [], warning, better: [], worse: [] };
  if (!b || !a || !before || !after || b.run === a.run) {
    const next = finished === 0 ? 'Run the suite once to get a baseline.' : 'Change a skill, then run the suite again.';
    return { before: b, after: b && a && b.run === a.run ? null : a, rows, verdict: null, reason: null, next, ...empty };
  }
  const skills = [...new Set([...Object.keys(a.revisions), ...Object.keys(b.revisions)])].sort();
  const changed = skills.filter((s) => a.revisions[s] !== b.revisions[s]).map((s) => ({ skill: s, from: b.revisions[s] ?? null, to: a.revisions[s] ?? null }));
  const was = new Map(taskTallies(before.trials).map((t) => [t.task, t]));
  const flipped = taskTallies(after.trials).flatMap((now) => {
    const w = was.get(now.task);
    if (!w || now.ran === 0 || w.ran === 0 || taskPasses(now) === taskPasses(w)) return [];
    return [{ task: now.task, was: w, now, to: taskPasses(now) ? 'pass' as const : 'fail' as const }];
  });
  const base = { before: b, after: a, rows, next: null, changed, flipped, warning, better: [] as MetricKey[], worse: [] as MetricKey[] };
  const notCounted = [b, a].find((s) => !s.counts);
  if (notCounted) {
    const what = notCounted.status === 'complete' ? 'a one-trial run' : notCounted.status;
    return { ...base, verdict: 'not comparable', reason: `Not comparable: run #${notCounted.number} is ${what}, so it never counts.` };
  }
  if (b.cohort !== a.cohort) {
    return { ...base, verdict: 'not comparable', reason: `Not comparable: the runs differ (${cohortChange(b.cohort, a.cohort)}).` };
  }
  const { better, worse } = changes(b, a);
  const all = allChecksMove(b, a);
  const up = better.length > 0 || all > 0;
  const down = worse.length > 0 || all < 0;
  const diff = a.passes - b.passes;
  const verdict = diff < 0 ? 'hurt' : down ? (up || diff > 0 ? 'mixed' : 'hurt') : up || diff > 0 ? 'helped' : 'no change';
  return { ...base, better, worse, verdict, reason: null };
}

/** Half a point: a share that moved less than this, as shown, didn't move. */
const MOVED = 0.005;

/** Whether the share of trials that passed every check rose (1), fell (−1) or held (0). */
function allChecksMove(b: CompareSide, a: CompareSide): -1 | 0 | 1 {
  const share = (s: CompareSide): number | null => (s.allChecks.ran ? s.allChecks.passed / s.allChecks.ran : null);
  const x = share(b);
  const y = share(a);
  if (x === null || y === null || Math.abs(y - x) <= MOVED) return 0;
  return y > x ? 1 : -1;
}

/** Which metrics got better and which worse from `b` to `a` (see the rules at the top). */
function changes(b: CompareSide, a: CompareSide): { better: MetricKey[]; worse: MetricKey[] } {
  const better: MetricKey[] = [];
  const worse: MetricKey[] = [];
  for (const key of METRIC_KEYS) {
    const x = b.metrics[key].value;
    const y = a.metrics[key].value;
    const share = !RULE[key].atMost && x !== null && y !== null ? y - x : 0;
    if (share < -MOVED || (b.checks[key] === 'pass' && a.checks[key] === 'fail')) worse.push(key);
    else if (share > MOVED || (b.checks[key] === 'fail' && a.checks[key] === 'pass')) better.push(key);
  }
  return { better, worse };
}
