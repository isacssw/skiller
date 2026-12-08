import { useEffect, useState, type ReactNode } from 'react';
import type { AgentCoverage, EvalsView, NeedRow, Overview, OverviewWorkflow, RunCompare } from '../../../../src/engine/types.ts';
import type { Target } from '../../shell/nav.logic.ts';
import { bridge } from '../../bridge.ts';
import { Badge, Button, Eyebrow, Icon, LOOP_SHORT, LoopStepper, PageHeader, Tile, cx, verdictOf, LiveDot, type LoopStepView, type PlanRequest } from '../../ui/index.ts';
import { allCovered, coverageTarget, guideProgress, improving, loopGuide, needsLine, reachTarget, runningNow, type LoopGuide, evidenceLine, evidenceNote, missingLinks, needAction, needTarget, needsYou, overviewSummary, reachLine, workflowAge, workflowOrder } from './overview.logic.ts';

/**
 * The first screen answers three questions above the fold: are my skills improving, is an eval running, what needs
 * me. Then the next step of the loop on one line, what needs you, the workflows, and the library at a glance.
 */
export function OverviewScreen({ overview, evals, inbox, inboxWords, onGo, onAdd, onPlan }: {
  overview: Overview;
  /** Suites and runs, read again every few seconds while a run is live (App polls them). */
  evals: EvalsView | undefined;
  /** The Inbox count the sidebar badge shows: the subtitle and the Inbox row count the same. */
  inbox: number;
  /** What the count stands for ("2 eval drafts to review"), as the badge's label says it. */
  inboxWords?: string;
  onGo: (target: Target) => void; onAdd: () => void; onPlan: (request: PlanRequest) => void;
}) {
  const o = overview;
  const sync = () => onPlan({ verb: 'Sync', load: () => bridge().api.planSync({}) });
  // Untested is missing evidence, not a problem: it sits under the list, so the count matches the rows above it.
  const { rows: needs, untested, urgent } = needsYou(o, inbox, inboxWords);
  const reach = reachTarget(o.reach.agents);
  const [built, setBuilt] = useState<{ id: string; title: string; at: string }[]>();
  const [compares, setCompares] = useState<Record<string, RunCompare | null>>({});
  useEffect(() => {
    const api = bridge().api;
    let stopped = false;
    // The guide follows the workflow you made or worked on last, so it reads when each one you built was saved.
    void api.workflows().catch(() => []).then(async (entries) => {
      const list = await Promise.all(entries.filter((e) => e.kind === 'built').map((e) => api.workflow(e.id).then(
        (w) => (w.built ? [{ id: e.id, title: w.built.title, at: w.built.updatedAt }] : []), () => [])));
      if (!stopped) setBuilt(list.flat());
    });
    // Improving: each workflow's latest two runs, compared against its thresholds.
    void Promise.all(overview.workflows.map((w) => api.compareRuns({ suiteId: w.suite }).then((c) => [w.id, c] as const, () => [w.id, null] as const)))
      .then((pairs) => { if (!stopped) setCompares(Object.fromEntries(pairs)); });
    return () => { stopped = true; };
  }, [overview]);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { setNow(new Date()); }, [evals]);
  const guide = evals && built ? loopGuide({ skills: o.skills.total, suites: evals.suites, runs: evals.runs, workflows: o.workflows, built }) : null;
  const titles = Object.fromEntries((evals?.suites ?? []).map((x) => [x.id, x.title]));
  const running = evals ? runningNow(evals.runs, titles, now) : null;
  const better = improving(o.workflows.map((w) => ({ entry: w.id, title: w.title, compare: compares[w.id] ?? null })));
  const verdict = better.state === 'compared' ? verdictOf(better.verdict) : null;
  const first = needs[0];
  // Before any eval, the Workflows strip and the Evals tile would each say "no eval yet" again; the untested line says it once.
  const noEvals = o.evidence.tested === 0 && evidenceLine(o, evals) === 'No evals yet';
  return (
    <div className="h-full overflow-auto pb-12">
      <PageHeader title="Overview" summary={<p className="mt-1 text-[13px] text-grave" data-testid="overview-summary">{overviewSummary(o)}</p>}>
        <Button tone={guide?.action?.target === 'add' ? 'primary' : 'handle'} onClick={onAdd}><Icon name="plus" />Add skill</Button>
      </PageHeader>
      <div className="space-y-8 px-8">
        <div className="grid grid-cols-3 gap-4">
          <Answer
            label="Improving"
            testid="answer-improving"
            big={verdict ? <><span aria-hidden className={verdict.tone === 'blood' ? 'text-blood-hot' : ''}>{verdict.glyph} </span>{verdict.word}</> : <span className="text-fog">Not compared yet</span>}
            line={better.state === 'compared' ? better.title : better.line}
            sub={better.state === 'compared' ? better.line : undefined}
            {...(better.entry ? { onOpen: () => onGo({ screen: 'workflows', entry: better.entry ?? undefined }) } : {})}
          />
          <Answer
            label="Running now"
            testid="answer-running"
            big={running?.state === 'live'
              ? <><span data-testid="live-mark" className="mr-2 inline-flex align-middle"><LiveDot className="size-2.5" /></span>{running.title}</>
              : <span className="text-fog"><span aria-hidden className="mr-2 inline-block size-2.5 rounded-full border border-grave align-middle" />Nothing running</span>}
            line={running ? running.line : '…'}
            sub={running?.state === 'live' && running.more ? `and ${running.more} more` : undefined}
            {...(running?.state === 'live' ? { onOpen: () => onGo({ screen: 'evals', open: { kind: 'run', id: running.id } }) } : {})}
          />
          <Answer
            label="Needs you"
            testid="answer-needs"
            big={urgent > 0 ? <span className="tabular-nums">{urgent}</span> : <span className="text-fog">All clear</span>}
            line={urgent > 0 ? needsLine(needs) : untested ? untested.text : 'Nothing waits on you'}
            {...(first ? { onOpen: () => onGo(needTarget(first)) } : {})}
          />
        </div>
        {guide ? <NextStep guide={guide} named={better.state === 'compared' ? better.title : null} onGo={onGo} onAdd={onAdd} /> : null}
        {o.skills.total === 0 ? <FirstLaunch overview={o} /> : null}
        <NeedsYou rows={needs} untested={untested} more={o.needsYou.more} onGo={onGo} />
        {/* Only workflows that have run: before any, the stepper above already leads to Workflows. */}
        {o.workflows.some((w) => w.latest) ? (
          <section aria-label="Workflows" role="region">
            <SectionTitle>Workflows</SectionTitle>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {workflowOrder(o.workflows.filter((w) => w.latest), guide?.focus?.entry).map((w) => <WorkflowRow key={w.id} workflow={w} verdict={compares[w.id]?.verdict ?? null} onOpen={() => onGo({ screen: 'workflows', entry: w.id })} />)}
            </ul>
          </section>
        ) : null}
        <section aria-label="Library" role="region">
          <div className={cx('grid gap-4', noEvals ? 'grid-cols-1' : 'grid-cols-2')}>
            {noEvals ? null : <Stat label="Evals" testid="tile-evidence" big={String(o.evidence.tested)} unit="tested" line={evidenceLine(o, evals)} note={evidenceNote(o) || undefined} onOpen={() => onGo({ screen: 'evals' })} />}
            <Stat label="Loaded by your agents" testid="tile-reach" big={String(o.reach.loadable)} unit={`/ ${o.reach.total}`} line={reachLine(o)} {...(reach ? { onOpen: () => onGo(reach) } : {})} />
          </div>
          <Coverage agents={o.reach.agents} onGo={onGo} onSync={sync} />
        </section>
      </div>
    </div>
  );
}

/** One of the three answers: a label, the answer in a word or two, and one line under it. The whole tile opens it. */
function Answer({ label, testid, big, line, sub, onOpen }: { label: string; testid: string; big: ReactNode; line: string; sub?: string | undefined; onOpen?: () => void }) {
  return (
    <Tile className={cx('group relative min-w-0 px-5 py-4', onOpen && 'transition-colors hover:border-line-strong')} role="group" aria-label={label} data-testid={testid}>
      <div className="flex items-center justify-between text-[13px] text-grave">
        {label}
        {onOpen ? <span aria-hidden className="opacity-0 transition-opacity group-hover:opacity-100">→</span> : null}
      </div>
      <div className="mt-2 text-xl font-semibold tracking-tight break-words text-bone" data-testid={`${testid}-big`}>{big}</div>
      <div className="mt-1 truncate text-[13px] text-fog" data-testid={`${testid}-line`} title={line}>{line}</div>
      {sub ? <div className="mt-0.5 truncate text-xs text-grave" title={sub}>{sub}</div> : null}
      {onOpen ? <button type="button" onClick={onOpen} aria-label={`Open ${label}: ${line}`} className="no-drag absolute inset-0 cursor-pointer rounded-xl hover:bg-white/[0.02]" /> : null}
    </Tile>
  );
}

/** The loop from a scan to proof: where you are as a named stepper, and the one action for the step you're on. */
function NextStep({ guide, named, onGo, onAdd }: { guide: LoopGuide; named: string | null; onGo: (target: Target) => void; onAdd: () => void }) {
  const now = guide.steps.find((s) => s.state === 'now');
  const { done, of } = guideProgress(guide);
  const steps: LoopStepView[] = guide.steps.map((s) => ({ id: s.id, short: LOOP_SHORT[s.id], state: s.state, detail: `${s.title}: ${s.detail}` }));
  const link = now?.link;
  return (
    <Tile className="space-y-3 px-5 py-4" role="region" aria-label="Next step" data-testid="next-step">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 text-[13px] text-fog">
          <span className="text-grave">Where you are{guide.focus && guide.focus.title !== named ? ` · ${guide.focus.title}` : ''}</span>
          <span className="sr-only" data-testid="next-step-progress">{done} of {of} steps done{now ? `; next: ${now.title}` : ''}</span>
        </div>
        {guide.action ? (
          <Button tone="primary" onClick={() => { const t = guide.action?.target; if (t === 'add') onAdd(); else if (t) onGo(t); }} data-testid="next-step-action">{guide.action.label}</Button>
        ) : null}
      </div>
      <LoopStepper steps={steps} className="flex-wrap" />
      {link || guide.drafts.length ? (
        <div className="text-xs text-grave" data-testid="next-step-drafts">
          {link ? <button type="button" className="no-drag mr-3 text-fog underline underline-offset-2 hover:text-bone" onClick={() => onGo(link.target)} data-testid="step-link">Or build a workflow</button> : null}
          {guide.drafts.length ? <>{guide.drafts.length === 1 ? 'Draft to review: ' : 'Drafts to review: '}
            {guide.drafts.map((d, i) => (
              <span key={d.id}>
                {i > 0 ? ', ' : ''}
                <button type="button" className="no-drag text-fog underline underline-offset-2 hover:text-bone" onClick={() => onGo(d.target)}>{d.title}</button>
              </span>
            ))}</> : null}
        </div>
      ) : null}
    </Tile>
  );
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 flex h-7 items-center justify-between">
      <h2 className="text-[13px] font-medium text-fog">{children}</h2>
      {aside}
    </div>
  );
}

function Stat({ label, testid, big, unit, line, note, onOpen }: { label: string; testid: string; big: string; unit?: string; line: string; note?: string; onOpen?: () => void }) {
  return (
    <Tile className={cx('group relative px-5 py-4', onOpen && 'transition-colors hover:border-line-strong')} role="region" aria-label={label} data-testid={testid}>
      <div className="flex items-center justify-between text-[13px] text-grave">
        {label}
        {onOpen ? <span aria-hidden className="opacity-0 transition-opacity group-hover:opacity-100">→</span> : null}
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span className="text-3xl font-semibold tracking-tight text-bone tabular-nums" data-testid={`${testid}-number`}>{big}</span>
        {unit ? <span className="text-[15px] text-grave">{unit}</span> : null}
      </div>
      <div className="mt-1 text-[13px] text-fog" data-testid={`${testid}-line`}>{line}</div>
      {note ? <div className="mt-0.5 text-xs text-grave">{note}</div> : null}
      {onOpen ? <button type="button" onClick={onOpen} aria-label={`Open ${label}`} className="no-drag absolute inset-0 cursor-pointer rounded-xl hover:bg-white/[0.02]" /> : null}
    </Tile>
  );
}

function FirstLaunch({ overview }: { overview: Overview }) {
  return (
    <Tile className="px-5 py-4" role="region" aria-label="First launch">
      <Eyebrow>What Skiller looked at</Eyebrow>
      <p className="selectable text-sm text-fog" data-testid="first-launch">
        {overview.folders.checked} agent skill folders under {overview.home}. {overview.folders.found === 0 ? 'None of them exist yet.' : `${overview.folders.found} exist, with no skills you installed.`}{' '}
        Add a skill from GitHub or create one with + Add skill. Connecting a team arrives in a later version.
      </p>
    </Tile>
  );
}

function WorkflowRow({ workflow: w, verdict: v, onOpen }: { workflow: OverviewWorkflow; verdict: RunCompare['verdict']; onOpen: () => void }) {
  const [now] = useState(() => new Date());
  const p = w.latest;
  const verdict = verdictOf(v);
  return (
    <li className="flex h-12 items-center gap-6 px-4 text-[13px]" data-testid="workflow-row">
      <button type="button" onClick={onOpen} className="no-drag w-36 truncate text-left font-medium text-bone hover:underline" title={`Open ${w.title}`}>{w.title}</button>
      <span className="w-16 shrink-0 text-fog" data-testid="workflow-verdict">{verdict ? <><span aria-hidden className={verdict.tone === 'blood' ? 'text-blood-hot' : ''}>{verdict.glyph} </span>{verdict.word}</> : null}</span>
      {p ? (
        <>
          <span className="text-grave" data-testid="workflow-completion" title="Trials passed: what the suite's pass policy counts">passed <b className="font-medium text-bone tabular-nums">{p.completion.passed}/{p.completion.ran}</b>{p.completion.errored ? ` · ${p.completion.errored} errored` : ''}</span>
          <span className="text-grave" data-testid="workflow-rubric">rubric <b className="font-medium text-bone tabular-nums">{p.rubric.score ?? '—'}</b>{p.rubric.incomplete ? ' incomplete' : ''}</span>
          <Spark points={w.spark} />
          <span className="text-grave" data-testid="workflow-age">#{p.number} · {workflowAge(p.date, now)}{p.status === 'partial' ? ' · partial' : ''}</span>
        </>
      ) : null}
      {w.stale ? <Badge tone="handle">STALE</Badge> : null}
      {w.stale ? <span className="text-xs text-grave" data-testid="workflow-stale">a skill changed since</span> : null}
    </li>
  );
}

// The sparkline draws in the icon's colours; SVG can't read Tailwind classes.
const C = { bone: '#ececef', void: '#09090b', grave: '#8e8e98' };

/** Completion over the latest runs; partial runs hollow. */
function Spark({ points }: { points: OverviewWorkflow['spark'] }) {
  const w = 96;
  const h = 22;
  const xs = points.map((_, i) => (points.length === 1 ? w / 2 : 3 + (i / (points.length - 1)) * (w - 6)));
  const y = (v: number) => 3 + (1 - v) * (h - 6);
  const line = points.flatMap((p, i) => (p.completion === null || p.partial ? [] : [`${xs[i] ?? 0},${y(p.completion)}`])).join(' ');
  return (
    <svg width={w} height={h} aria-hidden>
      <polyline points={line} fill="none" stroke={C.grave} strokeWidth={1.25} />
      {points.map((p, i) => (p.completion === null ? null : <circle key={i} cx={xs[i]} cy={y(p.completion)} r={2} fill={p.partial ? C.void : C.bone} stroke={C.bone} strokeWidth={1} />))}
    </svg>
  );
}

const DOT: Record<NeedRow['kind'], string> = {
  failing: 'bg-blood', errored: 'bg-grave', drift: 'bg-blood', clash: 'bg-grave', inbox: 'bg-bone', 'team-update': 'bg-grave', untested: 'bg-grave',
};

function NeedsYou({ rows, untested, more, onGo }: { rows: NeedRow[]; untested: NeedRow | undefined; more: number; onGo: (target: Target) => void }) {
  return (
    <section role="region" aria-label="Needs you">
      <div className="rounded-xl border border-line">
        {rows.length === 0 ? <p className="px-4 py-3 text-[13px] text-grave">All clear.</p> : (
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={'skill' in row ? `${row.kind}:${row.skill}` : row.kind} className="flex h-11 items-center gap-3 px-4 text-[13px]" data-testid="need-row">
                <span className={cx('size-1.5 shrink-0 rounded-full', DOT[row.kind])} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-grave">
                  {'skill' in row ? <span className="mr-2 font-medium text-bone">{row.skill}</span> : null}
                  <span data-testid="need-text">{row.kind === 'inbox' ? row.text.replace(/ to review$/, '') : row.text}</span>
                </span>
                <Button size="sm" tone="ghost" onClick={() => onGo(needTarget(row))}>{needAction(row)}</Button>
              </li>
            ))}
          </ul>
        )}
        {more > 0 ? <p className="border-t border-line px-4 py-2 text-xs text-grave">and {more} more: <button type="button" className="no-drag underline hover:text-bone" onClick={() => onGo({ screen: 'skills' })}>see all in Skills</button></p> : null}
      </div>
      {untested ? (
        <div className="mt-2 flex items-center gap-3 px-1 text-xs text-grave" data-testid="untested-row">
          <span data-testid="need-text">{untested.text}</span>
          <Button size="sm" tone="ghost" onClick={() => onGo(needTarget(untested))}>{needAction(untested)}</Button>
        </div>
      ) : null}
    </section>
  );
}

function Coverage({ agents, onGo, onSync }: { agents: AgentCoverage[]; onGo: (target: Target) => void; onSync: () => void }) {
  const missing = missingLinks(agents);
  if (allCovered(agents)) return null;
  return (
    <section role="region" aria-label="Agent coverage" className="mt-4">
      <SectionTitle aside={missing > 0 ? <Button size="sm" onClick={onSync}>Sync {missing} missing {missing === 1 ? 'link' : 'links'}</Button> : null}>Agents</SectionTitle>
      <div className="rounded-xl border border-line px-4 py-3">
        {agents.length === 0 ? <p className="text-[13px] text-grave">No agent folders on this Mac.</p> : (
          <ul className="space-y-1">
            {agents.map((a) => <CoverageRow key={a.agent} agent={a} onGo={onGo} />)}
          </ul>
        )}
      </div>
    </section>
  );
}

function CoverageRow({ agent: a, onGo }: { agent: AgentCoverage; onGo: (target: Target) => void }) {
  const target = coverageTarget(a);
  const pct = a.total === 0 ? 0 : (a.loadable / a.total) * 100;
  const body: ReactNode = (
    <>
      <span className="w-24 shrink-0 text-bone">{a.label}</span>
      <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-ink-hot" aria-hidden>
        <span className="block h-full rounded-full bg-fog" style={{ width: `${pct}%` }} />
      </span>
      <span className="w-10 shrink-0 text-right text-grave tabular-nums">{a.loadable}/{a.total}</span>
    </>
  );
  return (
    <li data-testid={`coverage-${a.agent}`} title={`Reads ${a.reads.join(' and ')}`}>
      {target ? (
        <button type="button" onClick={() => onGo(target)} aria-label={`${a.label} ${a.loadable} of ${a.total}: show the ${a.missing.length} missing`} className="no-drag -mx-2 flex h-8 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 text-left text-[13px] hover:bg-ink">{body}</button>
      ) : (
        <div className="flex h-8 items-center gap-3 text-[13px]" aria-label={`${a.label} ${a.loadable} of ${a.total}`}>{body}</div>
      )}
    </li>
  );
}
