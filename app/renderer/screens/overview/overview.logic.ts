// The Overview's words and links. Pure: the tiles' lines and where each row and bar leads.
import type { AgentCoverage, NeedRow, Overview, RunCompare } from '../../../../src/engine/types.ts';
import type { Target } from '../../shell/nav.logic.ts';
import { MAC, type PlatformWords } from '../../ui/platform.logic.ts';

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/**
 * What needs you, with the Inbox counted as the sidebar badge counts it (`inbox`, the team's live count): one number
 * for the subtitle, the badge and the Inbox row. The Inbox row stands for each item in it, not for one. Untested sits
 * apart: missing evidence is never bad health.
 */
export function needsYou(o: Overview, inbox = o.inbox, words = `${inbox} waiting in the Inbox`): { rows: NeedRow[]; untested: NeedRow | undefined; urgent: number } {
  const others = o.needsYou.rows.filter((r) => r.kind !== 'untested' && r.kind !== 'inbox');
  const row: NeedRow[] = inbox > 0 ? [{ kind: 'inbox', count: inbox, text: words }] : [];
  // The plan's order: failing, errored, drift, clash, then the Inbox, then team updates.
  const at = others.findIndex((r) => r.kind === 'team-update');
  const rows = at < 0 ? [...others, ...row] : [...others.slice(0, at), ...row, ...others.slice(at)];
  const urgentOthers = o.needsYou.urgent - (o.needsYou.rows.some((r) => r.kind === 'inbox') || o.inbox > 0 ? 1 : 0);
  return { rows, untested: o.needsYou.rows.find((r) => r.kind === 'untested'), urgent: Math.max(0, urgentOthers) + inbox };
}

/**
 * The line under the title: how many skills. What needs you is the Needs you answer's own count, so it isn't
 * said twice.
 */
export function overviewSummary(o: Overview, w: PlatformWords = MAC): string {
  if (o.skills.total === 0) return `No skills found on ${w.here} yet.`;
  // Where they live only when it isn't all here: "12 skills · 9 private · 3 team".
  const s = o.skills;
  const parts = [[s.private, 'private'], [s.shared, 'shared'], [s.team, 'team']].filter(([n]) => Number(n) > 0).map(([n, w]) => `${n} ${w}`);
  return [`${plural(s.total, 'skill')} of yours`, ...(s.private === s.total ? [] : parts)].join(' · ');
}

/** Suites as Evals lists them, to tell "no evals yet" from suites that wait on a run. */
type SuiteCount = { suites: { id: string; status: string }[]; runs: { suite: string }[] };

/** The Evidence tile's line. With no skill tested yet, it still counts the suites you have and whether any has run. */
export function evidenceLine(o: Overview, evals?: SuiteCount): string {
  const e = o.evidence;
  if (e.tested === 0) {
    const all = evals?.suites ?? [];
    const suites = all.filter((s) => s.status === 'draft' || s.status === 'approved');
    const drafting = all.filter((s) => s.status === 'drafting').length;
    const being = drafting ? `${plural(drafting, 'suite')} being drafted` : '';
    if (suites.length === 0) return being || 'No evals yet';
    const ran = suites.filter((s) => evals?.runs.some((r) => r.suite === s.id)).length;
    const line = `${plural(suites.length, 'suite')} drafted, ${ran === 0 ? 'none run yet' : `${ran} run, none scored yet`}`;
    return being ? `${line} · ${being}` : line;
  }
  // Only counts that aren't zero: "4 fail", not "0 pass · 4 fail".
  return [[e.pass, 'pass'], [e.fail, 'fail'], [e.stale, 'stale']].filter(([n]) => Number(n) > 0).map(([n, w]) => `${n} ${w}`).join(' · ');
}

/** Which suites and agents the Evidence tile sums up: never one universal pass or fail. */
export function evidenceNote(o: Overview): string {
  const e = o.evidence;
  if (e.suites === 0) return '';
  return `${plural(e.suites, 'suite')}${e.models.length ? ` · ${e.models.join(', ')}` : ''}`;
}

export function reachLine(o: Overview, w: PlatformWords = MAC): string {
  const gaps = o.reach.total - o.reach.loadable;
  if (o.reach.agents.every((a) => a.state !== 'in-use')) return `No agent skill folders found on ${w.here}.`;
  const names = o.reach.agents.filter((a) => a.state === 'in-use').map((a) => a.label);
  const all = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? 'Every agent';
  return gaps === 0 ? `${all} load${names.length === 1 ? 's' : ''} every skill` : `${plural(gaps, 'skill')} not loaded by every agent`;
}

/** Where a Needs you row leads: the skill it names, the Evals screen or the Inbox. */
export function needTarget(row: NeedRow): Target {
  switch (row.kind) {
    case 'failing':
    case 'errored':
      return { screen: 'evals', open: { kind: 'run', id: row.run } };
    case 'drift':
    case 'clash':
    case 'team-update':
      return { screen: 'skills', focus: { label: row.skill, names: [row.skill], select: row.skill } };
    case 'inbox':
      return { screen: 'inbox' };
    case 'untested':
      // Drafting starts from a skill (its Evals tab): Skills, showing the untested ones.
      return { screen: 'skills', focus: { label: 'No eval yet', names: [], evidence: 'untested' } };
  }
}

/** The button on a Needs you row. */
export function needAction(row: NeedRow): string {
  switch (row.kind) {
    case 'failing':
    case 'errored': return 'Open run';
    case 'drift': return 'Diff';
    case 'clash': return 'Show';
    case 'inbox': return 'Review';
    case 'team-update': return 'Update';
    case 'untested': return 'Show them';
  }
}

/** A coverage bar leads to Skills, narrowed to that agent's gaps; no gaps, no link. */
export function coverageTarget(a: AgentCoverage): Target | null {
  return a.state === 'in-use' && a.missing.length > 0
    ? { screen: 'skills', focus: { label: `Missing from ${a.label}`, names: a.missing } }
    : null;
}

/** The Reach tile leads to Skills, narrowed to every skill some agent lacks; no gaps, no link. */
export function reachTarget(agents: AgentCoverage[]): Target | null {
  const names = [...new Set(agents.filter((a) => a.state === 'in-use').flatMap((a) => a.missing))].sort();
  return names.length > 0 ? { screen: 'skills', focus: { label: 'Not loaded by every agent', names } } : null;
}

/** The links Sync missing looks at: each agent's gaps, counted once per agent. Clashes are explained in its preview. */
export const missingLinks = (agents: AgentCoverage[]): number => agents.reduce((n, a) => n + a.missing.length, 0);

/** How long ago a run was: "today", "1d", "3d". */
export function workflowAge(date: string, now: Date): string {
  const h = Math.max(0, Math.round((now.getTime() - Date.parse(date)) / 3_600_000));
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

// --- The loop: what to do next

type LoopStepId = 'skills' | 'workflow' | 'eval' | 'baseline' | 'change' | 'rerun' | 'compare';
/** `link`: a second way through the step (build a workflow when the guide follows one you picked). */
type LoopStep = { id: LoopStepId; title: string; state: 'done' | 'now' | 'later'; detail: string; link?: { label: string; target: Target } };
export type LoopGuide = {
  /** The workflow the guide follows: the one you made or worked on last (its suite, once it has one), or none yet. */
  focus: { suite: string | null; title: string; entry: string | null } | null;
  steps: LoopStep[];
  /** The one action for the step that is `now`. */
  action: { label: string; target: Target | 'add' } | null;
  /** Drafts still waiting for review that the guide does not follow: shown quietly, below the main action. */
  drafts: { id: string; title: string; target: Target }[];
};

type LoopInput = {
  skills: number;
  /** `updatedAt`: when its latest version was made; null while the agent drafts the first. */
  suites: { id: string; title: string; status: 'drafting' | 'draft' | 'approved' | 'retired'; targetKind?: 'workflow' | 'skill'; updatedAt?: string | null }[];
  runs: { suite: string; status: string; partial: boolean; createdAt: string }[];
  workflows: { id: string; suite: string; stale: boolean }[];
  /** The workflows you built (`built:<id>`), with when you last saved each. */
  built?: { id: string; title: string; at: string }[];
};

type Suite = LoopInput['suites'][number];
type Candidate = { suite: Suite | undefined; title: string; entry: string | null; at: string };

/**
 * Each suite as the loop sees it. Runs use only an approved version, so a suite that has run has one approved: a newer
 * draft of it does not undo the approval, and the guide stays on its runs.
 */
function effective(input: LoopInput): Suite[] {
  return input.suites.filter((s) => s.status !== 'retired')
    .map((s) => (s.status === 'draft' && input.runs.some((r) => r.suite === s.id) ? { ...s, status: 'approved' as const } : s));
}

/** A draft that an approved suite for the same skill or workflow already covers. */
const superseded = (s: Suite, all: Suite[]): boolean =>
  s.status === 'draft' && all.some((o) => o.id !== s.id && o.status === 'approved' && o.title === s.title && (o.targetKind ?? 'workflow') === (s.targetKind ?? 'workflow'));

/**
 * What the guide could follow: each suite, and each workflow you built that has no suite yet. Each one's latest
 * activity is its newest run, suite version or save; a suite the agent is drafting is being worked on now.
 */
function candidates(input: LoopInput, all: Suite[]): Candidate[] {
  const built = input.built ?? [];
  const latestRun = (suite: string) => input.runs.filter((r) => r.suite === suite).map((r) => r.createdAt).sort().at(-1) ?? '';
  const ofSuite = (s: Suite) => built.find((b) => s.targetKind !== 'skill' && b.title === s.title);
  const suites = all.filter((s) => !superseded(s, all)).map((s): Candidate => {
    const b = ofSuite(s);
    const entry = input.workflows.find((w) => w.suite === s.id)?.id ?? b?.id ?? null;
    const at = s.status === 'drafting' ? '\uffff' : [latestRun(s.id), s.updatedAt ?? '', b?.at ?? ''].sort().at(-1) ?? '';
    return { suite: s, title: s.title, entry, at };
  });
  const bare = built.filter((b) => !suites.some((c) => c.entry === b.id || (c.suite && ofSuite(c.suite) === b)))
    .map((b): Candidate => ({ suite: undefined, title: b.title, entry: b.id, at: b.at }));
  return [...suites, ...bare];
}

const TITLES: Record<LoopStepId, string> = {
  skills: 'Your skills', workflow: 'Pick or build a workflow', eval: 'Draft an eval and approve it', baseline: 'Run a baseline',
  change: 'Change a skill', rerun: 'Run it again', compare: 'Compare before / after',
};

/**
 * The path from a scan to proof that a change helped: skills, a workflow, an approved eval, a baseline run, a change,
 * another run, then before and after. It follows the workflow you made or worked on last, and names one next action.
 * A draft waiting for review leads only when nothing else is on the way: approved suites, their runs, a draft the
 * agent is writing now and a workflow you just built come first, and the drafts left over are listed quietly.
 */
export function loopGuide(input: LoopInput): LoopGuide {
  const complete = (suite: string) => input.runs.filter((r) => r.suite === suite && r.status === 'complete' && !r.partial);
  const all = effective(input);
  const waiting = (c: Candidate) => c.suite?.status === 'draft';
  const picked = [...candidates(input, all)].sort((a, b) => Number(waiting(a)) - Number(waiting(b)) || b.at.localeCompare(a.at)
    || Number(b.suite?.status === 'approved') - Number(a.suite?.status === 'approved'))[0];
  const suite = picked?.suite;
  const workflow = suite ? input.workflows.find((w) => w.suite === suite.id) : undefined;
  const runs = suite ? complete(suite.id).length : 0;
  const stale = workflow?.stale ?? false;
  const done: Record<LoopStepId, boolean> = {
    skills: input.skills > 0,
    workflow: picked !== undefined,
    eval: suite?.status === 'approved',
    baseline: runs >= 1,
    change: runs >= 2 || stale,
    rerun: runs >= 2 && !stale,
    compare: false,
  };
  const order: LoopStepId[] = ['skills', 'workflow', 'eval', 'baseline', 'change', 'rerun', 'compare'];
  const now = order.find((id) => !done[id]) ?? 'compare';
  const name = picked?.title ?? 'the workflow';
  const detail: Record<LoopStepId, string> = {
    skills: input.skills > 0 ? `${plural(input.skills, 'skill')} of yours found` : 'Add one from GitHub or create one',
    workflow: picked ? name : 'A playbook from your files, or one you build from your skills',
    eval: suite?.status === 'approved' ? 'Approved' : suite?.status === 'drafting' ? 'The agent is drafting the tasks now' : suite ? 'The agent drafts the tasks; you read and approve them' : 'The agent drafts the tasks; you approve',
    baseline: runs >= 1 ? 'Done' : 'Runs each task in a sandbox and scores it',
    change: stale ? 'A skill changed since the last run' : runs >= 2 ? 'Done' : 'Edit by hand, or ask the agent and approve its diff',
    rerun: runs >= 2 && !stale ? 'Done' : 'Same suite, same model, so the runs compare',
    compare: runs >= 2 ? 'Against your thresholds' : 'Needs two complete runs',
  };
  const steps = order.map((id): LoopStep => ({
    id, title: TITLES[id], state: done[id] ? 'done' : id === now ? 'now' : 'later', detail: detail[id],
    ...(id === 'workflow' && picked ? { link: { label: 'or build one', target: { screen: 'workflows' } } } : {}),
  }));
  const focus = picked ? { suite: suite?.id ?? null, title: picked.title, entry: picked.entry } : null;
  const studio: Target = suite ? { screen: 'evals', open: { kind: 'suite', id: suite.id } }
    : picked?.entry ? { screen: 'evals', open: { kind: 'draft', target: { kind: 'workflow', id: picked.entry } } } : { screen: 'workflows' };
  const map: Target = focus?.entry ? { screen: 'workflows', entry: focus.entry } : { screen: 'workflows' };
  const actions: Record<LoopStepId, LoopGuide['action']> = {
    skills: { label: 'Add skill', target: 'add' },
    workflow: { label: 'Open Workflows', target: { screen: 'workflows' } },
    eval: { label: suite?.status === 'draft' ? `Review the ${name} draft` : suite?.status === 'drafting' ? `Follow the ${name} draft` : picked ? `Draft an eval for ${name}` : 'Draft eval', target: studio },
    baseline: { label: `Run ${name}`, target: studio },
    change: { label: `Change a skill in ${name}`, target: map },
    rerun: { label: `Run ${name} again`, target: studio },
    compare: { label: 'See before / after', target: map },
  };
  const drafts = all.filter((s) => s.status === 'draft' && s.id !== suite?.id && !superseded(s, all))
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    .map((s): LoopGuide['drafts'][number] => ({ id: s.id, title: s.title, target: { screen: 'evals', open: { kind: 'suite', id: s.id } } }));
  return { focus, steps, action: actions[now], drafts };
}

/**
 * The Next step card's button. Adding a skill is the header's + Add skill, made primary while it is the next step,
 * so the card adds no second Add skill button.
 */
export const stepButton = (g: Pick<LoopGuide, 'action'>): { label: string; target: Target } | null => {
  const a = g.action;
  return a && a.target !== 'add' ? { label: a.label, target: a.target } : null;
};

/**
 * The Workflows list in the order you'd look for one: the workflow the guide follows first, then those with runs, the
 * latest run first, then the rest as the engine lists them. So a workflow you just built and ran is never below
 * ones that never ran.
 */
export function workflowOrder<W extends { id: string; latest: { date: string } | null }>(workflows: W[], follows: string | null | undefined): W[] {
  const rank = (w: W): number => (w.id === follows ? 0 : w.latest ? 1 : 2);
  return workflows.map((w, i) => ({ w, i }))
    .sort((a, b) => rank(a.w) - rank(b.w) || (b.w.latest?.date ?? '').localeCompare(a.w.latest?.date ?? '') || a.i - b.i)
    .map((x) => x.w);
}


// --- The three answers above the fold: improving? running? needs you?

/** A run still going: queued, running, or waiting on the agent. */
const LIVE = new Set(['queued', 'running', 'waiting']);
type RunLike = { id: string; number: number; suite: string; status: string; createdAt: string; counts: { scheduled: number; completed: number } };

/** Is an eval running now? The newest live run with its progress, else when the last one started. */
export function runningNow(runs: RunLike[], titles: Record<string, string>, now: Date):
  | { state: 'live'; id: string; title: string; line: string; more: number }
  | { state: 'idle'; line: string } {
  const live = runs.filter((r) => LIVE.has(r.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const r = live[0];
  if (r) {
    const title = titles[r.suite] ?? r.suite;
    return { state: 'live', id: r.id, title, line: `run #${r.number} · ${r.counts.completed} of ${r.counts.scheduled} done`, more: live.length - 1 };
  }
  const last = runs.map((x) => x.createdAt).sort().at(-1);
  // Before any run, nothing more to say: "no eval yet" is said once, under Needs you.
  return { state: 'idle', line: last ? `Last run ${workflowAge(last, now)}` : '' };
}

/** Are my skills improving? The latest comparison of two runs: its verdict, the workflow, the runs and thresholds. */
export type ImprovingInput = { entry: string; title: string; compare: Pick<RunCompare, 'verdict' | 'before' | 'after'> | null };
export function improving(rows: ImprovingInput[]):
  | { state: 'compared'; verdict: Exclude<RunCompare['verdict'], null | 'not comparable'>; entry: string; title: string; line: string }
  | { state: 'none'; line: string; entry: string | null } {
  const compared = rows.flatMap((r) => {
    const c = r.compare;
    return c?.before && c.after && c.verdict && c.verdict !== 'not comparable' ? [{ r, c: { ...c, before: c.before, after: c.after, verdict: c.verdict } }] : [];
  }).sort((a, b) => b.c.after.date.localeCompare(a.c.after.date));
  const top = compared[0];
  if (!top) return { state: 'none', line: rows.length ? 'Needs two complete runs' : 'Run a workflow\'s eval twice', entry: rows[0]?.entry ?? null };
  const { r, c } = top;
  return { state: 'compared', verdict: c.verdict, entry: r.entry, title: r.title, line: `#${c.before.number} → #${c.after.number} · ${c.after.passes} of ${c.after.measured} thresholds` };
}

/** What needs you, as a count and its kinds: "1 failed run · 2 eval drafts". */
export function needsLine(rows: NeedRow[]): string {
  if (rows.length === 0) return 'All clear';
  const n = (kind: NeedRow['kind']) => rows.filter((r) => r.kind === kind).length;
  const inbox = rows.find((r) => r.kind === 'inbox');
  const parts = [
    n('failing') ? plural(n('failing'), 'failed run') : '',
    n('errored') ? plural(n('errored'), 'errored run') : '',
    n('drift') ? `${n('drift')} drifted` : '',
    n('clash') ? plural(n('clash'), 'name used twice', 'names used twice') : '',
    inbox ? inbox.text.replace(/ to review$/, '') : '',
    n('team-update') ? plural(n('team-update'), 'update') : '',
  ].filter(Boolean);
  return parts.slice(0, 2).join(' · ') + (parts.length > 2 ? ' · …' : '');
}

/** The loop's progress: steps done of all. */
export const guideProgress = (g: Pick<LoopGuide, 'steps'>): { done: number; of: number } => ({ done: g.steps.filter((s) => s.state === 'done').length, of: g.steps.length });

/** Every agent in use loads every skill: coverage fits on one line, with no bars to read. */
export function allCovered(agents: AgentCoverage[]): boolean {
  const used = agents.filter((a) => a.state === 'in-use');
  return used.length > 0 && used.every((a) => a.missing.length === 0 && a.loadable === a.total);
}
