// The Before / after panel's pure half: each metric and its threshold in words, the deltas, the verdict line, and
// the Edit thresholds form (percentages, minutes and dollars in; the API's ratios out). No React, so tests import it.
import type { CompareSide, MetricCheck, MetricKey, RunCompare, RunMetric, ThresholdsView, ThresholdValues } from '../../../../src/engine/types.ts';
import { VERDICT } from '../../ui/verdict.logic.ts';

/** Each metric's one name, and (`hint`) what it counts, one ⓘ away instead of a parenthesis in the name. */
export const METRICS: { key: MetricKey; label: string; hint?: string; threshold: keyof ThresholdValues; kind: 'ratio' | 'minutes' | 'dollars' }[] = [
  // Work done: every check but QA proof, which has its own row. A trial's ✓ needs every check: Trials passed, the
  // suite's pass policy's number, is its own row (allChecksRow).
  { key: 'completion', label: 'Work done', hint: 'Trials that pass every check but QA proof, which has its own row.', threshold: 'completion', kind: 'ratio' },
  { key: 'requiredCriteria', label: 'Required criteria met', threshold: 'requiredCriteria', kind: 'ratio' },
  { key: 'qaProof', label: 'QA proof', threshold: 'qaProof', kind: 'ratio' },
  { key: 'noWeakenedTests', label: 'No weakened tests', threshold: 'noWeakenedTests', kind: 'ratio' },
  { key: 'shouldNotRefused', label: 'Should-not tasks passed', threshold: 'shouldNotRefused', kind: 'ratio' },
  // Medians, as the engine measures them: a run's total ÷ its trials can differ.
  { key: 'minutesPerTrial', label: 'Minutes per trial', threshold: 'maxMinutesPerTrial', kind: 'minutes' },
  { key: 'costPerTrialUsd', label: 'Cost per trial', threshold: 'maxCostPerTrialUsd', kind: 'dollars' },
];

const kindOf = (key: MetricKey) => METRICS.find((m) => m.key === key)?.kind ?? 'ratio';
const round = (v: number, places: number): string => String(Number(v.toFixed(places)));
/** Minutes as shown: one decimal under 10 ("1.0 min", never "1 min" beside "1.7 min"), whole minutes above. */
const minutes = (v: number): string => `${v < 10 ? v.toFixed(1) : String(Math.round(v))} min`;
const dollars = (v: number): string => `$${v.toFixed(2)}`;

/** A value rounded the way it is shown, so a change is the difference of the two numbers on screen. */
function asShown(key: MetricKey, v: number): number {
  const kind = kindOf(key);
  if (kind === 'ratio') return Math.round(v * 100) / 100;
  if (kind === 'minutes') return v < 10 ? Number(v.toFixed(1)) : Math.round(v);
  return Number(v.toFixed(2));
}

/** The change between two values as they are shown, so "1.0 min → 1.7 min" says +0.7 min. Null when either is missing. */
export function shownDelta(key: MetricKey, before: number | null | undefined, after: number | null | undefined): number | null {
  if (before === null || before === undefined || after === null || after === undefined) return null;
  return asShown(key, after) - asShown(key, before);
}

/** A metric's value: "7/9 · 78%", "12 min", "$0.50", or "not measured". */
export function metricText(key: MetricKey, m: RunMetric | null): string {
  if (!m || m.value === null) return 'not measured';
  const kind = kindOf(key);
  if (kind === 'minutes') return minutes(m.value);
  if (kind === 'dollars') return dollars(m.value);
  const p = `${Math.round(m.value * 100)}%`;
  return m.count ? `${m.count.hit}/${m.count.of} · ${p}` : p;
}

/** A threshold as it reads: "≥ 80%", "≤ 30 min", "≤ $3.00". */
export function thresholdText(key: MetricKey, t: ThresholdValues): string {
  const meta = METRICS.find((m) => m.key === key);
  if (!meta) return '';
  const v = t[meta.threshold];
  return meta.kind === 'ratio' ? `≥ ${Math.round(v * 100)}%` : `≤ ${meta.kind === 'minutes' ? `${round(v, 1)} min` : dollars(v)}`;
}

/** The change from before to after: "+11 pts", "−3 min", "+$0.10", "no change", or "—" when either isn't measured. */
export function deltaText(key: MetricKey, delta: number | null): string {
  if (delta === null) return '—';
  const kind = kindOf(key);
  const size = kind === 'ratio' ? Math.round(delta * 100) : Number(delta.toFixed(kind === 'minutes' ? 1 : 2));
  if (size === 0) return 'no change';
  const sign = size > 0 ? '+' : '−';
  const abs = Math.abs(size);
  return kind === 'ratio' ? `${sign}${abs} pts` : kind === 'minutes' ? `${sign}${abs} min` : `${sign}$${abs.toFixed(2)}`;
}

/** Whether a change is for the better: higher ratios, fewer minutes and dollars. Null when there's nothing to say. */
export function deltaBetter(key: MetricKey, delta: number | null): boolean | null {
  if (delta === null || Math.abs(delta) < 1e-9) return null;
  return kindOf(key) === 'ratio' ? delta > 0 : delta < 0;
}

/**
 * A change's colour: bone for better; blood only for a change the engine counts as worse (a share fell, or it crossed
 * into fail); grey for the rest, such as a minute more that stays inside its bar.
 */
export function deltaTone(key: MetricKey, delta: number | null, worse: readonly MetricKey[]): 'bone' | 'blood' | 'grave' {
  const better = deltaBetter(key, delta);
  if (better) return 'bone';
  return better === false && worse.includes(key) ? 'blood' : 'grave';
}

/** The name of the number the suite's pass policy and a run's PASS / FAIL count, the same on every screen. */
export const ALL_CHECKS = 'Trials passed';

/** What Trials passed counts, one ⓘ away wherever the name shows. */
export const ALL_CHECKS_HINT = 'A trial passes when every check passes. The suite\'s pass policy counts these.';

/**
 * The line beside the thresholds: which bar is the suite's pass policy (it decides a run's PASS / FAIL, on Trials
 * passed) and which are thresholds for comparing runs, Skiller's proposal until you set your own.
 */
export function thresholdsNote(t: Pick<ThresholdsView, 'proposal' | 'completion'>, passAt: number | null | undefined): string {
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  const policy = passAt === null || passAt === undefined ? '' : `Only the pass policy (${pct(passAt)} of trials pass every check) decides a run's PASS or FAIL. `;
  return t.proposal ? `${policy}The rest are Skiller's proposal for comparing runs: Edit thresholds to set your own.` : `${policy}The rest are yours, for comparing runs.`;
}

/** The Trials passed row: each side's count and PASS / FAIL, the change, and the suite's pass policy as its bar. */
export function allChecksRow(c: Pick<RunCompare, 'before' | 'after'>, passAt: number | null | undefined): {
  before: string; after: string; beforeCheck: 'pass' | 'fail' | 'no verdict' | null; afterCheck: 'pass' | 'fail' | 'no verdict' | null; change: string; better: boolean | null; bar: string;
} {
  const text = (s: CompareSide | null): string => (!s ? '—' : s.allChecks.ran ? `${s.allChecks.passed}/${s.allChecks.ran} · ${Math.round((s.allChecks.passed / s.allChecks.ran) * 100)}%` : 'not measured');
  // A partial, one-trial or rubric-incomplete run has no PASS / FAIL against the policy.
  const check = (s: CompareSide | null): 'pass' | 'fail' | 'no verdict' | null => (!s ? null : s.allChecks.verdict ?? 'no verdict');
  const share = (s: CompareSide | null): number | null => (s?.allChecks.ran ? s.allChecks.passed / s.allChecks.ran : null);
  const [x, y] = [share(c.before), share(c.after)];
  const d = x === null || y === null ? null : y - x;
  return {
    before: text(c.before), after: text(c.after), beforeCheck: check(c.before), afterCheck: check(c.after),
    change: deltaText('completion', d), better: deltaBetter('completion', d),
    bar: passAt === null || passAt === undefined ? 'pass policy' : `≥ ${Math.round(passAt * 100)}% · pass policy`,
  };
}

/** A check in words: the badge says it, colour only adds to it. `no verdict`: a run the pass policy can't judge. */
export const checkWord = (c: MetricCheck | 'no verdict' | null): string => (c === null ? '' : c === 'not measured' ? 'n/a' : c === 'no verdict' ? 'not judged' : c);

/** A check as a glyph, ✓ or ✗, with its word for a screen reader; anything else stays a short word. */
export const checkGlyph = (c: MetricCheck | 'no verdict' | null): string | null => (c === 'pass' ? '✓' : c === 'fail' ? '✗' : null);

/** Rubric points that count as a move worth naming in the verdict line. */
const RUBRIC_MOVE = 5;

type VerdictInput = Pick<RunCompare, 'before' | 'after' | 'verdict' | 'reason' | 'next' | 'better' | 'worse'>;

/**
 * One line under the verdict's headline: what improved, what dropped, what still fails. Its own words, not the
 * verdict's (Better / Worse name the whole comparison).
 */
export interface VerdictLine { word: 'Improved' | 'Dropped' | 'Still failing'; text: string }

/**
 * The verdict in plain words: "◆ Mixed · thresholds met 3 → 4 of 7", then "Improved: should-not tasks passed
 * 0/1 → 1/1.", "Dropped: required criteria met 2/3 → 1/3.", "Still failing: trials passed 0/3 → 1/3, QA proof 1/3."
 * The headline's word and glyph are the shared verdict (ui/verdict.logic.ts). Improved names what got better and no
 * longer fails; Dropped is the engine's list (a share fell, or it crossed into fail); Still failing the rest that
 * fail, with the change when there was one. Not comparable says why; fewer than two runs, what to do next.
 *
 * The verdict as a headline and its lines, so Before / after can show the headline in bold and each group on its own
 * line, with only Dropped in the alarm colour. `verdictText` is the same, as one sentence.
 */
export function verdictLines(c: VerdictInput): { head: string; lines: VerdictLine[] } {
  if (!c.verdict || !c.before || !c.after) return { head: c.next ?? 'Nothing to compare yet.', lines: [] };
  if (c.verdict === 'not comparable') return { head: c.reason ?? 'Not comparable.', lines: [] };
  const b = c.before;
  const a = c.after;
  // Short values: "1/3", "67%", "1.7 min", "$0.57".
  const value = (key: MetricKey, side: CompareSide): string => short(metricText(key, side.metrics[key] ?? null));
  const named = (keys: MetricKey[]): string => keys.map((k) => {
    const [x, y] = [value(k, b), value(k, a)];
    return `${inSentence(labelOf(k))} ${x === y ? y : `${x} → ${y}`}`;
  }).join(', ');
  const keys = METRICS.map((m) => m.key);
  const better = keys.filter((k) => c.better.includes(k) && a.checks[k] !== 'fail');
  const worse = keys.filter((k) => c.worse.includes(k));
  const still = keys.filter((k) => a.checks[k] === 'fail' && !worse.includes(k));
  // Trials passed goes with the rest: better when its share rose, worse when it fell, still failing
  // while the run fails the suite's pass policy.
  const all = allChecksRow(c, null);
  const allNamed = (): string => `${inSentence(ALL_CHECKS)} ${all.before === all.after ? short(all.after) : `${short(all.before)} → ${short(all.after)}`}`;
  const allIn = all.better === true && a.allChecks.verdict !== 'fail' ? 'better' : all.better === false ? 'worse' : a.allChecks.verdict === 'fail' ? 'still' : null;
  const group = (keys: MetricKey[], where: 'better' | 'worse' | 'still'): string => [allIn === where ? allNamed() : '', keys.length ? named(keys) : ''].filter(Boolean).join(', ');
  // The rubric has no threshold, but a move of RUBRIC_MOVE points or more is named, so "Same" never hides it.
  const rb = b.rubric.score;
  const ra = a.rubric.score;
  const moved = rb !== null && ra !== null && Math.abs(ra - rb) >= RUBRIC_MOVE;
  const v = VERDICT[c.verdict];
  // The headline names what moved, so it never reads as "no change" beside Better or Worse: the threshold count only
  // when it changed, the rubric when it moved, else the first metric that did.
  const thresholds = a.passes !== b.passes ? `thresholds met ${b.passes} → ${a.passes} of ${a.measured}` : null;
  const rubric = moved ? `rubric ${rb} → ${ra}` : null;
  const first = c.verdict === 'hurt' ? (allIn === 'worse' ? allNamed() : worse[0] ? named([worse[0]]) : null)
    : c.verdict === 'helped' ? (allIn === 'better' ? allNamed() : better[0] ? named([better[0]]) : null) : null;
  const parts = [thresholds, rubric].filter(Boolean);
  // Worse alone doesn't say whether the suite still passes, so a Worse headline says that too.
  const [pb, pa] = [b.allChecks.verdict, a.allChecks.verdict];
  const suite = c.verdict !== 'hurt' || !pa ? null
    : pa === 'pass' ? (pb === 'pass' ? 'suite still passes' : 'suite passes')
    : pb === 'pass' ? 'suite now fails' : 'suite still fails';
  const title = `${v.glyph} ${v.word} · ${[...(parts.length ? parts : [first ?? `${a.passes} of ${a.measured} thresholds met`]), ...(suite ? [suite] : [])].join(' · ')}`;
  const lines: VerdictLine[] = [];
  for (const [word, keys, where] of [['Improved', better, 'better'], ['Dropped', worse, 'worse'], ['Still failing', still, 'still']] as const) {
    const g = group(keys, where);
    if (g) lines.push({ word, text: `${g}.` });
  }
  return { head: title, lines };
}

export function verdictText(c: VerdictInput): string {
  const { head, lines } = verdictLines(c);
  return [/[.!?]$/.test(head) ? head : `${head}.`, ...lines.map((l) => `${l.word}: ${l.text}`)].join(' ');
}

const labelOf = (key: MetricKey): string => METRICS.find((m) => m.key === key)?.label ?? key;
/** "0/3 · 0%" → "0/3". */
const short = (text: string): string => text.replace(/ · \d+%$/, '');
/** "Required criteria met" → "required criteria met"; "QA proof" keeps its capitals. */
const inSentence = (label: string): string => (/^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1));

/** The Edit thresholds form: what the inputs show. */
export type ThresholdForm = Record<keyof ThresholdValues, string>;

/** Ratios as percentages, minutes and dollars as they are. */
export function toForm(t: ThresholdValues): ThresholdForm {
  const pct = (v: number): string => round(v * 100, 1);
  return {
    completion: pct(t.completion), requiredCriteria: pct(t.requiredCriteria), qaProof: pct(t.qaProof), noWeakenedTests: pct(t.noWeakenedTests),
    shouldNotRefused: pct(t.shouldNotRefused), maxMinutesPerTrial: String(t.maxMinutesPerTrial), maxCostPerTrialUsd: String(t.maxCostPerTrialUsd),
  };
}

/** The form back to the API's values, or the first problem in words. */
export function fromForm(form: ThresholdForm): { values: ThresholdValues } | { error: string } {
  const out: ThresholdValues = { completion: 0, requiredCriteria: 0, qaProof: 0, noWeakenedTests: 0, shouldNotRefused: 0, maxMinutesPerTrial: 0, maxCostPerTrialUsd: 0 };
  for (const m of METRICS) {
    const raw = form[m.threshold].trim();
    const v = raw === '' ? Number.NaN : Number(raw);
    if (m.kind === 'ratio') {
      if (!Number.isFinite(v) || v < 0 || v > 100) return { error: `${m.label}: a percentage from 0 to 100.` };
      out[m.threshold] = v / 100;
    } else if (m.kind === 'minutes') {
      if (!Number.isFinite(v) || v < 0.1 || v > 1440) return { error: `${m.label}: 0.1 to 1440 minutes.` };
      out[m.threshold] = v;
    } else {
      if (!Number.isFinite(v) || v < 0 || v > 1000) return { error: `${m.label}: $0 to $1000.` };
      out[m.threshold] = v;
    }
  }
  return { values: out };
}

/** Whether a run can be the baseline, and why not. */
export function baselineOff(point: { status: string; counts?: boolean } | null, isBaseline: boolean): string | null {
  if (!point) return 'Still running.';
  if (isBaseline) return 'Already the baseline.';
  if (point.status !== 'complete' || point.counts === false) return 'Only a complete run can be the baseline.';
  return null;
}

/** A metric that failed, and why in one line (null when the engine has no line), with the run to open. */
export function rowWhy(row: Pick<RunCompare['rows'][number], 'key' | 'beforeCheck' | 'afterCheck'>, c: Pick<RunCompare, 'before' | 'after'>): { text: string | null; full: string | null; run: string; number: number } | null {
  const side = c.after ? (row.afterCheck === 'fail' ? c.after : null) : (row.beforeCheck === 'fail' ? c.before : null);
  if (!side) return null;
  const full = side.why[row.key] ?? null;
  // The headline only; the detail in brackets is on the run page and on hover.
  return { text: full ? full.replace(/ \(.*$/s, '') : null, full, run: side.run, number: side.number };
}

/** The rubric score beside the thresholds: "76/100" each side and the change in points. It has no threshold. */
export function rubricRow(c: Pick<RunCompare, 'before' | 'after'>): { before: string; after: string; change: string; better: boolean | null } {
  const text = (r: { score: number | null; incomplete: boolean } | undefined): string =>
    (!r ? '—' : r.score === null ? 'not graded' : `${r.score}/100${r.incomplete ? ' · a grade missing' : ''}`);
  const b = c.before?.rubric.score ?? null;
  const a = c.after?.rubric.score ?? null;
  const d = b === null || a === null ? null : a - b;
  return {
    before: text(c.before?.rubric), after: text(c.after?.rubric),
    change: d === null ? '—' : d === 0 ? 'no change' : `${d > 0 ? '+' : '−'}${Math.abs(d)}`,
    better: d === null || d === 0 ? null : d > 0,
  };
}

/** One run and nothing after it: the next step is to change a skill, not to run again. */
export const changeFirst = (c: Pick<RunCompare, 'before' | 'after' | 'verdict'> | undefined): boolean => !!c?.before && !c.after && c.verdict === null;

/**
 * The next step on Before / after, which decides the one bone button. `change`: a threshold still fails (or there is
 * one run) and no skill changed since the latest run, so Ask the agent to propose a fix leads; running the same skills
 * again is not the next step. `run`: a skill changed since the latest run, so Run eval leads. Null: nothing to say.
 */
export function nextStep(c: Pick<RunCompare, 'before' | 'after' | 'verdict'> | undefined, changedSinceLatest: boolean): 'change' | 'run' | null {
  if (!c?.before) return null;
  if (changedSinceLatest) return 'run';
  if (changeFirst(c)) return 'change';
  return Object.values((c.after ?? c.before).checks).includes('fail') ? 'change' : null;
}

/** "Not fully scored", in one line: what it means wherever a count of such trials shows. */
export const NOT_FULLY_SCORED = 'The judge answered "can\'t tell" on at least one criterion.';

/**
 * Under the rubric score: how many trials were not fully scored, and whether that touches the required criteria, so
 * "Required criteria met 3/3" beside "2 of 3 trials not fully scored" doesn't read as a contradiction.
 */
export function rubricNote(r: { graded: number; ungraded: number; unknown: number; incomplete: boolean } | undefined): string | null {
  if (!r?.unknown) return null;
  const of = r.graded + r.unknown + r.ungraded;
  const head = `${r.unknown} of ${of} trial${of === 1 ? '' : 's'} not fully scored`;
  return r.incomplete
    ? `${head}: the judge said "can't tell" on a required criterion, which counts as not met.`
    : `${head}: the judge said "can't tell" only on optional criteria, so required criteria can still all be met.`;
}

/** The skills to offer when asking the agent to fix one: the workflow's entry first, then the rest by name. */
export const fixSkills = (revisions: Record<string, string>, entry: string | undefined): string[] => {
  const names = Object.keys(revisions).sort((a, b) => a.localeCompare(b));
  return entry && names.includes(entry) ? [entry, ...names.filter((n) => n !== entry)] : names;
};

/** What the Before / after toggle opens, in words: the metrics of run #1, or of #1 → #2. */
export const detailsLabel = (open: boolean, before: number, after: number | undefined): string =>
  (open ? 'Hide metrics' : `Show metrics · ${after === undefined ? `run #${before}` : `#${before} → #${after}`}`);

/** A changed skill as a link to what changed: "tdd · View change"; one added or gone says so. */
export const changedLabel = (c: { skill: string; from: string | null; to: string | null }): string =>
  `${c.skill} · ${c.from === null ? 'Added' : c.to === null ? 'Removed' : 'View change'}`;

