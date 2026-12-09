import { useEffect, useState, type ReactNode } from 'react';
import type { Workflow } from '../../../../src/core/types.ts';
import type { Grade } from '../../../../src/engine/model.ts';
import type { RunView, TrialView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Badge, Button, EditMenu, SkillsTouch, StateMark, Eyebrow, InfoTip, Input, PageHeader, ProposeDialog, Tile, cx, failedTasks, fixGoal, runSkills, when, arrowFocus } from '../../ui/index.ts';
import {
  CELL, CHECK_LABEL, CRITERION_MET_HELP, checkSummary, changedLabel, criterionCells, criterionName, limitsLine, NOT_FULLY_SCORED_HELP, compareTarget, duration, eventBadge, failuresFirst, money, percent, rowTrial,
  rubricCountsLine, runGoing, runMove, runPrimary, runStatusWord, runSubtitle, runVerdict, showPassK, taskWhyLine, trialsPassed, type Mark,
} from './evals.logic.ts';
import { usePoll } from './usePoll.ts';

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const TONE = { bone: 'text-bone', blood: 'text-blood-hot', fog: 'text-fog', grave: 'text-grave' } as const;

/** One run: its manifest, the live task × trial grid, spend, Cancel, and a trial's transcript. */
export function RunPanel({ runId, initialTrial, onBack, onSuite, onSkill, onCompare }: {
  runId: string; initialTrial?: { task: string; attempt: number } | undefined; onBack: () => void; onSuite: (suiteId: string) => void;
  /** Opens a skill's drawer on Content, where the agent's proposal shows. */
  onSkill?: ((name: string) => void) | undefined;
  /** Opens the workflow's Before / after with these two runs, expanded. */
  onCompare?: ((c: { entry: string; before: string; after: string }) => void) | undefined;
}) {
  const { value: run, error, set, reload } = usePoll<RunView>(() => bridge().api.run(runId), (r) => runGoing(r.status));
  const [picked, setPicked] = useState<{ task: string; attempt: number } | undefined>(initialTrial);
  const [cancelling, setCancelling] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [grown, setGrown] = useState<string>();
  const [fixing, setFixing] = useState(false);
  const markTask = (task: string, action: 'validate' | 'regression') => {
    setFailed(undefined);
    bridge().api.markTask({ suiteId: runSuite, task, action }).then((v) => {
      setGrown(`${action === 'validate' ? `Marked ${task} as a fair test` : `Moved ${task} to regression`} in v${v.suite?.version ?? '?'}, a draft: approve it in the deep check before it runs.`);
      reload();
    }, (e: unknown) => setFailed(errorText(e)));
  };
  const runSuite = run?.manifest.suite.id ?? '';
  // The workflow the run tests, to say each skill's role in it. Read once a run says which.
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const workflowId = run?.target?.kind === 'workflow' ? run.target.id : null;
  useEffect(() => {
    if (!workflowId) return;
    let stopped = false;
    bridge().api.workflow(workflowId).then((w) => { if (!stopped) setWorkflow(w); }, () => {});
    return () => { stopped = true; };
  }, [workflowId]);

  if (!run) return <div className="p-10 font-semibold text-fog" role={error ? 'alert' : undefined}>{error ?? 'Reading the run…'}</div>;
  const m = run.manifest;
  const going = runGoing(run.status);
  const failedCount = failedTasks(run.grid).length;
  const comparing = compareTarget(run);
  const skills = runSkills(m.revisions, run.target, workflow);
  const primary = runPrimary({ going, failed: onSkill ? failedCount : 0, canCompare: comparing !== null && onCompare !== undefined });
  const cancel = () => {
    setCancelling(true);
    bridge().api.cancelRun(runId).then(set, (e: unknown) => setFailed(errorText(e))).finally(() => setCancelling(false));
  };

  return (
    <div className="flex h-full">
      <section className="min-w-0 flex-1 overflow-auto pb-10" aria-label="Run">
        <PageHeader
          title={`Run #${m.number} · ${m.suite.title} v${m.suite.version}`}
          back={{ label: 'All deep checks', onClick: onBack }}
          wrap
          summary={<p className="mt-1"><SkillsTouch writes={false} /></p>}
        >
          <>
            <Button tone="ghost" size="sm" onClick={() => onSuite(m.suite.id)}>Open suite</Button>
            {going ? <Button tone="handle" onClick={cancel} disabled={cancelling}>{cancelling ? 'Cancelling…' : 'Cancel (keep finished trials)'}</Button> : null}
            {!going && onSkill && failedCount > 0 && skills.length ? <EditMenu skills={skills} onSkill={onSkill} /> : null}
            {!going && onSkill && failedCount > 0 ? <Button tone={primary === 'fix' ? 'primary' : 'handle'} onClick={() => setFixing(true)}>Ask the agent to propose a fix…</Button> : null}
            {comparing && onCompare && !going ? <Button tone="primary" onClick={() => onCompare(comparing)}>Compare before / after</Button> : null}
          </>
        </PageHeader>
        {fixing && onSkill ? (
          <ProposeDialog skills={Object.keys(m.revisions)} roles={skills.length > 1 ? skills : undefined} runId={runId} goal={fixGoal(m.number, run.grid)} onClose={() => setFixing(false)} onStarted={(p) => onSkill(p.skill)} />
        ) : null}
        <div className="space-y-5 px-8">
          {/* The verdict line sits under the title at full width, so the header's actions never squeeze or cover it. */}
          <div className="-mt-4 space-y-1.5">
            <VerdictLine run={run} going={going} />
            {run.changed.length ? (
              <p className="flex items-center gap-1.5 text-xs text-fog" data-testid="run-changed">
                <span aria-hidden className="text-grave">●</span>{changedLabel(run.changed)}
                <InfoTip label="What changed">Changed between the suite's approval and this run: {run.changed.join(', ')}.</InfoTip>
              </p>
            ) : null}
          </div>
          {failed ? <p role="alert" className="text-sm font-medium text-blood-hot">{failed}</p> : null}
          {run.note ? <p className="text-sm text-fog" role="note" data-testid="run-note">{run.note}</p> : null}
          {grown ? (
            <Tile className="flex items-center gap-3 px-5 py-3 text-sm text-bone" role="status" data-testid="suite-grown">
              {grown}<Button size="sm" tone="ghost" className="ml-auto" onClick={() => onSuite(m.suite.id)}>Open suite</Button>
            </Tile>
          ) : null}
          {run.score ? (
            <Tile className="space-y-3 px-5 py-4" role="region" aria-label="Results">
              {run.checks.length ? (
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums" aria-label="Code checks" data-testid="result-checks">
                  {checkSummary(run.checks).map((c) => (
                    <li key={c.check} data-check={c.check} data-failed={c.failed || undefined} className={cx('whitespace-nowrap', c.failed ? 'font-medium text-blood-hot' : 'text-fog')}>
                      <span aria-hidden>{c.failed ? '✗' : '✓'}</span> {c.text}
                    </li>
                  ))}
                </ul>
              ) : null}
              {run.criterionScores.length ? <Criteria scores={run.criterionScores} /> : null}
            </Tile>
          ) : null}
          <Tile className="px-5 py-4" role="region" aria-label="Trials">
            <Eyebrow>Trials</Eyebrow>
            <table className="text-sm">
              <tbody>
                {failuresFirst(run.grid).map((row) => {
                  const t = run.tasks.find((x) => x.task === row.task);
                  const failedRow = row.cells.some((c) => c.outcome === 'fail');
                  const why = failedRow ? taskWhyLine(row.why) : null;
                  const more = failedRow ? row.more.flatMap((w) => taskWhyLine(w) ?? []) : [];
                  return (
                  <tr key={row.task} className="border-b border-line last:border-0" data-grid-row={row.task}>
                    <td className="py-1.5 pr-6">
                      <span className="font-medium text-bone" title={row.task}>{row.title}</span>
                      {t?.validated ? <> <Badge tone="handle">FAIR TEST</Badge></> : null}
                      {t?.class === 'regression' ? <> <Badge tone="handle">REGRESSION</Badge></> : null}
                      {why ? <TaskWhyLines first={why} more={more} /> : null}
                    </td>
                    {row.cells.map((c) => {
                      const cell = CELL[c.outcome];
                      const selected = picked?.task === row.task && picked.attempt === c.attempt;
                      return (
                        <td key={c.attempt} className="px-1 py-1">
                          <button
                            type="button"
                            aria-label={`${row.task} trial ${c.attempt}: ${cell.word}`}
                            title={`Trial ${c.attempt}: ${cell.word}`}
                            data-cell={`${row.task}--${c.attempt}`}
                            data-outcome={c.outcome}
                            disabled={c.outcome === 'queued' || c.outcome === 'not-run'}
                            onClick={() => setPicked({ task: row.task, attempt: c.attempt })}
                            className={cx('h-8 w-8 rounded-lg border text-base font-semibold', selected ? 'border-bone' : 'border-line hover:border-fog', TONE[cell.tone])}
                          >{cell.glyph}</button>
                        </td>
                      );
                    })}
                    <td className="pl-3">
                      {rowTrial(row) !== null ? (
                        <Button size="sm" tone="ghost" aria-label={`View trial of ${row.title}`} data-testid="view-trial"
                          onClick={() => { const attempt = rowTrial(row); if (attempt !== null) setPicked({ task: row.task, attempt }); }}>View trial</Button>
                      ) : null}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </Tile>
          <details className="rounded-xl border border-line bg-panel px-5 py-3" role="region" aria-label="What ran" data-testid="manifest">
            <summary className="no-drag cursor-pointer text-xs font-medium text-grave hover:text-fog">What ran</summary>
            <dl className="mt-2 grid grid-cols-[140px_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="font-medium text-grave">Suite</dt><dd className="selectable font-mono break-all text-fog">{m.suite.id} v{m.suite.version} · {m.suite.digest}</dd>
              <dt className="font-medium text-grave">Skills</dt><dd className="selectable font-mono text-fog">{Object.entries(m.revisions).map(([n, r]) => `${n}@${r.slice(0, 12)}`).join(' · ')}</dd>
              <dt className="font-medium text-grave">Agent</dt><dd className="text-fog">{m.agent}{m.model ? ` · ${m.model}` : ''} ({m.backend})</dd>
              <dt className="font-medium text-grave">Where</dt><dd className="text-fog">{m.host === 'mac' ? 'This Mac' : 'Server'} · {m.sandbox} · model API: {m.apiHosts.join(', ') || 'none'}</dd>
              <dt className="font-medium text-grave">Harness</dt><dd className="text-fog">{m.harness} · graders {m.graders}</dd>
              <dt className="font-medium text-grave">Limits</dt><dd className="text-fog">{limitsLine(m.limits)}</dd>
            </dl>
          </details>
        </div>
      </section>
      {picked ? (
        <Transcript key={`${picked.task}--${picked.attempt}`} criteria={run.criteria} runId={runId} task={picked.task} attempt={picked.attempt} onClose={() => setPicked(undefined)}
          onGrown={(text) => { setGrown(text); reload(); }} info={going ? undefined : run.tasks.find((x) => x.task === picked.task)} onMark={(action) => markTask(picked.task, action)} />
      ) : null}
    </div>
  );
}

const Glyph = ({ mark }: { mark: Pick<Mark, 'glyph' | 'tone'> }) => <span aria-hidden className={TONE[mark.tone]}>{mark.glyph}</span>;

/**
 * The run's one line under its title. Done: ✗ Fail · 0 of 2 trials passed · rubric 80 · ▼ vs #1 · $0.77 · 2 min, with
 * what each part means one ⓘ away. Running: a live mark and N of M done.
 */
function VerdictLine({ run, going }: { run: RunView; going: boolean }) {
  const s = run.score;
  const parts: { key: string; node: ReactNode }[] = [];
  if (going) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-fog" data-testid="run-summary">
        <StateMark state="running"><span data-testid="run-status">{runStatusWord(run.status, run.partial)}</span></StateMark>
        <span className="whitespace-nowrap" data-testid="run-progress">{runSubtitle(run)}</span>
      </p>
    );
  }
  if (s && run.status === 'complete') {
    const v = runVerdict(s);
    parts.push({ key: 'status', node: <span className="inline-flex items-center gap-1"><Glyph mark={v} /><span className={cx('font-semibold', TONE[v.tone])} data-testid="run-status">{v.word}</span><InfoTip label="What the verdict means">{v.why}</InfoTip></span> });
  } else {
    const word = runStatusWord(run.status, run.partial);
    const why = run.partial ? 'A partial run: kept as evidence of what ran, never counted as a pass.' : s?.why ?? null;
    parts.push({ key: 'status', node: <span className="inline-flex items-center gap-1"><Glyph mark={{ glyph: run.status === 'errored' ? '✗' : '○', tone: run.status === 'errored' ? 'blood' : 'grave' }} /><span className={cx('font-medium', run.status === 'errored' ? 'text-blood-hot' : 'text-bone')} data-testid="run-status">{word}</span>{why ? <InfoTip label="What this means">{why}</InfoTip> : null}</span> });
  }
  if (s) {
    parts.push({ key: 'passed', node: <span data-testid="result-completion">{trialsPassed(s.completion)}{s.completion.errored ? ` · ${s.completion.errored} errored` : ''}</span> });
    parts.push({ key: 'rubric', node: (
      <span className="inline-flex items-center gap-1" data-testid="result-rubric">
        rubric {s.rubric.score ?? '—'}{s.rubric.incomplete ? ' · a grade missing' : ''}
        <InfoTip label="About the rubric"><span data-testid="rubric-counts">The judge's score out of 100; {rubricCountsLine(s.rubric)}.</span>{s.rubric.unknown ? <> {NOT_FULLY_SCORED_HELP}</> : null}</InfoTip>
      </span>
    ) });
    if (showPassK(s)) parts.push({ key: 'passk', node: <span data-testid="result-passk" title="pass@3: the chance at least one of 3 tries passes. pass^3: the chance all 3 pass.">pass@3 {percent(s.passAt3)} · pass^3 {percent(s.passHat3)}</span> });
    const move = runMove(s, run.compare);
    if (move) {
      parts.push({ key: 'move', node: (
        <span className="inline-flex items-center gap-1" data-testid="result-compare" data-move={move.glyph}>
          <Glyph mark={move} /><span className={move.tone === 'blood' ? 'text-blood-hot' : undefined}>{move.text}</span>
          <InfoTip label={`Against run #${run.compare?.comparable ? run.compare.with.number : ''}`}><span data-testid="result-compare-tip">{move.tip}</span></InfoTip>
        </span>
      ) });
    }
  } else if (run.status !== 'complete') {
    parts.push({ key: 'counts', node: <span>{runSubtitle(run)}</span> });
  }
  if (s) {
    if (run.spendUsd !== null) parts.push({ key: 'spend', node: <span title="Spent on this run">{money(run.spendUsd)}</span> });
    parts.push({ key: 'time', node: <span>{duration(run.seconds)}</span> });
  }
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-fog tabular-nums" data-testid="run-summary">
      {parts.map((p, i) => <span key={p.key} className="inline-flex items-center gap-2 whitespace-nowrap">{i ? <span aria-hidden className="text-grave">·</span> : null}{p.node}</span>)}
    </p>
  );
}

/** Each rubric criterion as a short row: name, required, met, average. The full text is one ▸ away; ↑ ↓ move between rows. */
function Criteria({ scores }: { scores: RunView['criterionScores'] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div data-testid="criterion-scores">
      <table className="w-full max-w-2xl text-sm" aria-label="Score of each criterion">
        <thead>
          <tr className="text-left text-[11px] font-medium text-grave">
            <th className="pb-1 font-medium"><span className="inline-flex items-center gap-1.5"><span>Criteria</span><InfoTip label="What met means"><span data-testid="criterion-help">{CRITERION_MET_HELP} Average: of the 0–4 scores.</span></InfoTip></span></th>
            <th className="w-16 pb-1 text-right font-medium">Met</th>
            <th className="w-20 pb-1 text-right font-medium">Average</th>
          </tr>
        </thead>
        <tbody onKeyDown={(e) => arrowFocus(e, '[data-criterion-toggle]')}>
          {scores.flatMap((c) => {
            const { name, long } = criterionName(c);
            const cells = criterionCells(c);
            const shown = open.has(c.id);
            const row = (
              <tr key={c.id} className="border-t border-line" data-criterion-score={c.id}>
                <td className="py-1 pr-3">
                  <span className="inline-flex items-center gap-2">
                    <button type="button" data-criterion-toggle aria-expanded={long ? shown : undefined} title={long ? undefined : c.criterion}
                      onClick={() => { if (long) toggle(c.id); }}
                      className={cx('no-drag -ml-1 inline-flex items-baseline gap-1.5 rounded-md px-1 text-left font-medium text-bone', long ? 'hover:text-white' : 'cursor-default')}>
                      <span aria-hidden className="inline-block w-3 text-xs text-fog">{long ? (shown ? '▾' : '▸') : ''}</span>{name}
                    </button>
                    {c.required ? <Badge tone="handle">REQUIRED</Badge> : null}
                  </span>
                </td>
                <td className={cx('py-1 text-right tabular-nums', cells.short && c.required ? 'font-medium text-blood-hot' : 'text-fog')} data-testid="criterion-met">{cells.met}</td>
                <td className="py-1 text-right text-fog tabular-nums" data-testid="criterion-average">{cells.average}{c.unknown ? <span className="text-grave" title={`${c.unknown} can't tell`}> ?</span> : null}</td>
              </tr>
            );
            return shown ? [row, <tr key={`${c.id}-text`} data-criterion-text={c.id}><td colSpan={3} className="pb-2 pl-5 text-[13px] text-fog">{c.criterion}</td></tr>] : [row];
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Why a task failed: its first reason, and "+ N more" that opens the rest in place. */
function TaskWhyLines({ first, more }: { first: string; more: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="max-w-xl text-xs text-blood-hot" data-testid="task-why">
      <div>
        {first}
        {more.length ? <> <button type="button" className="no-drag font-medium text-fog underline-offset-2 hover:text-bone hover:underline" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="task-why-more">{open ? 'less' : `+ ${more.length} more`}</button></> : null}
      </div>
      {open ? more.map((l) => <div key={l}>{l}</div>) : null}
    </div>
  );
}

/** A trial's timeline: skill loads, tools, refusals, mock PR events, code checks, and grades with their reasons. */
function Transcript({ runId, task, attempt, criteria, onClose, onGrown, info, onMark }: {
  runId: string; task: string; attempt: number; criteria: Record<string, string>; onClose: () => void; onGrown: (text: string) => void;
  /** The task's place in the suite; absent while the run goes. */
  info: RunView['tasks'][number] | undefined; onMark: (action: 'validate' | 'regression') => void;
}) {
  const { value: t, error, set } = usePoll<TrialView>(() => bridge().api.trial({ runId, task, attempt }), (v) => v.outcome === 'running' || v.outcome === 'queued');
  const [failed, setFailed] = useState<string>();
  const addFailure = () => {
    setFailed(undefined);
    bridge().api.addFailureAsTask({ runId, task, attempt }).then((v) => {
      const added = v.suite?.tasks.at(-1);
      onGrown(`Added ${added?.id ?? 'the failure'} to v${v.suite?.version ?? '?'}, a draft: approve it in the deep check before it runs.`);
    }, (e: unknown) => setFailed(errorText(e)));
  };
  const start = t?.startedAt ? Date.parse(t.startedAt) : null;
  return (
    <aside className="flex w-[520px] shrink-0 flex-col overflow-auto border-l border-line" aria-label="Transcript">
      <div className="drag h-10 shrink-0" />
      <div className="space-y-4 px-6 pb-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Eyebrow className="mb-0.5">Transcript</Eyebrow>
            <h2 className="text-lg font-semibold">{task} · trial {attempt}</h2>
          </div>
          <Button size="sm" tone="ghost" onClick={onClose} aria-label="Close transcript">✕</Button>
        </div>
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        {t ? (
          <>
            <p className="text-sm text-fog" data-testid="trial-summary">
              <span className={cx('font-medium', t.outcome === 'pass' ? 'text-bone' : 'text-blood-hot')}>{CELL[t.outcome].word}</span>
              {' · '}{duration(t.seconds)} · cost {money(t.costUsd)}{t.reason ? ` · ${t.reason}` : ''}
            </p>
            {t.codeChecks.length ? (
              <div>
                <Eyebrow className="mb-1">Code checks</Eyebrow>
                <ul className="space-y-0.5 text-sm">
                  {t.codeChecks.map((c) => <li key={c.check}><span className={cx('font-medium', c.passed ? 'text-bone' : 'text-blood-hot')}>{c.passed ? '✓' : '✗'} {CHECK_LABEL[c.check]}</span> <span className="text-fog">· {c.detail}</span></li>)}
                </ul>
              </div>
            ) : null}
            {failed ? <p role="alert" className="text-sm font-medium text-blood-hot">{failed}</p> : null}
            {t.outcome === 'fail' ? <Button size="sm" onClick={addFailure}>Add failure as task</Button> : null}
            {info?.inSuite && !info.validated ? (
              <div className="space-y-1" data-testid="fair-test">
                <Button size="sm" onClick={() => onMark('validate')}>Mark as fair test</Button>
                <p className="text-xs text-grave">You read this task and agree it tests the right thing. Saves a new draft of the suite to approve.</p>
              </div>
            ) : null}
            {info?.inSuite && info.validated && info.reliable && info.class === 'capability' ? (
              <div className="space-y-1">
                <Button size="sm" onClick={() => onMark('regression')}>Move to regression</Button>
                <p className="text-xs text-grave">It passes reliably: keep it as a check that must go on passing.</p>
              </div>
            ) : null}
            {t.grades.length ? (
              <div>
                <Eyebrow className="mb-1">Grades · Agree or Disagree on each model grade; the grade itself never changes</Eyebrow>
                <ul className="space-y-2 text-sm" aria-label="Grades">
                  {t.grades.map((g) => (
                    <GradeRow key={`${g.grader}-${g.criterion}`} grade={g} label={criteria[g.criterion] ?? g.criterion}
                      review={t.reviews.find((r) => r.criterion === g.criterion) ?? null}
                      onReview={(verdict, note) => { void bridge().api.reviewGrade({ runId, task, attempt, criterion: g.criterion, verdict, note }).then(set, (e: unknown) => setFailed(errorText(e))); }} />
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <Eyebrow className="mb-1">Timeline</Eyebrow>
              <ol className="selectable space-y-1.5" aria-label="Timeline">
                {t.events.map((e, i) => {
                  const badge = eventBadge(e);
                  return (
                    <li key={i} className="flex items-baseline gap-2 text-sm" data-event={e.kind}>
                      <span className="w-12 shrink-0 text-right text-xs text-grave tabular-nums">{start ? `${Math.max(0, Math.round((Date.parse(e.at) - start) / 1000))}s` : ''}</span>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <span className="min-w-0 text-fog">{e.text}{e.detail ? <span className="block text-xs text-grave">{e.detail}</span> : null}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          </>
        ) : null}
      </div>
    </aside>
  );
}

/** One grade, its reason, and your Agree / Disagree with a note, kept beside it. */
function GradeRow({ grade: g, label, review, onReview }: {
  grade: Grade; label: string; review: TrialView['reviews'][number] | null; onReview: (verdict: 'agree' | 'disagree', note: string) => void;
}) {
  const [note, setNote] = useState(review?.note ?? '');
  const [verdict, setVerdict] = useState<'agree' | 'disagree' | null>(null);
  return (
    <li className="rounded-xl border border-line px-3 py-2" data-grade={g.criterion}>
      <div><span className="font-medium text-bone">{label}: {g.score === 'unknown' ? 'can\'t tell' : `${g.score} / 4`}</span> <span className="text-fog">· {g.grader} · {g.why}</span></div>
      {review ? (
        <p className="mt-1 text-xs text-bone" data-testid="grade-review">
          <Badge tone={review.verdict === 'agree' ? 'handle' : 'blood'}>{review.verdict === 'agree' ? 'YOU AGREE' : 'YOU DISAGREE'}</Badge>
          {review.note ? <span className="ml-2 text-fog">“{review.note}”</span> : null}
          <span className="ml-2 text-grave">{review.by} · {when(review.at)}</span>
        </p>
      ) : null}
      {g.grader === 'model' ? (
        <div className="mt-1.5 flex items-center gap-2">
          <Button size="sm" tone={verdict === 'agree' ? 'handle' : 'ghost'} aria-pressed={verdict === 'agree'} onClick={() => setVerdict('agree')}>Agree</Button>
          <Button size="sm" tone={verdict === 'disagree' ? 'handle' : 'ghost'} aria-pressed={verdict === 'disagree'} onClick={() => setVerdict('disagree')}>Disagree</Button>
          <Input aria-label={`Note on ${label}`} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="min-w-0 flex-1 text-xs" />
          <Button size="sm" disabled={!verdict} onClick={() => { if (verdict) { onReview(verdict, note); setVerdict(null); } }}>Save</Button>
        </div>
      ) : null}
    </li>
  );
}
