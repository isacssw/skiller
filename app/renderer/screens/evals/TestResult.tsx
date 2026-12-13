import { useEffect, useState } from 'react';
import type { RunView, ScoreView, TrialView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, ChatIcon, ChatLog, DrawerClose, Eyebrow, InfoTip, PageHeader, StateMark, Tile, ToolRow, WorkingLine, behindDrawer, cx, day, drawerClass, errorText, escapeClosesDrawer, timeline, useDrawerFocus } from '../../ui/index.ts';
import { CELL, CHECK_LABEL, WITHOUT_WORD, duration, failuresFirst, fixOff, fixWanted, goingLine, gradeLabel, money, resultSubtitle, rowTrial, runGoing, runStatusWord, scoreChips, taskDone, taskWhyLine, tasksDone, testSkill, vsLastRun, type Mark } from './evals.logic.ts';
import { usePoll } from './usePoll.ts';

const TONE = { bone: 'text-bone', blood: 'text-blood-hot', fog: 'text-fog', grave: 'text-grave' } as const;
const Glyph = ({ mark }: { mark: Pick<Mark, 'glyph' | 'tone'> }) => <span aria-hidden className={TONE[mark.tone]}>{mark.glyph}</span>;

/** One "does it do the job?" result, full width: tasks done, vs last run, each task and its tries, the score over time, a transcript. */
export function TestResult({ runId, initialTrial, onRun, onSkill }: {
  runId: string; initialTrial?: { task: string; attempt: number } | undefined;
  /** Opens another run of the same test, from the score over time. */
  onRun: (runId: string) => void;
  /** Opens the skill's Test tab; `fixRun` asks it to start Fix it on this run. */
  onSkill?: ((name: string, options?: { suiteId?: string; fixRun?: string }) => void) | undefined;
}) {
  const { value: run, error, set } = usePoll<RunView>(() => bridge().api.run(runId), (r) => runGoing(r.status));
  const [picked, setPicked] = useState<{ task: string; attempt: number } | undefined>(initialTrial);
  const [cancelling, setCancelling] = useState(false);
  const [failed, setFailed] = useState<string>();
  // Fix it edits the skill: only one that is yours to edit (the drawer's rule), else the result says why not.
  const skillName = run ? testSkill(run.target, Object.keys(run.manifest.revisions)) : null;
  const [fixBlock, setFixBlock] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!skillName) return;
    let stopped = false;
    bridge().api.skillDetail(skillName).then((d) => { if (!stopped) setFixBlock(fixOff(d)); }, () => { if (!stopped) setFixBlock(fixOff(null)); });
    return () => { stopped = true; };
  }, [skillName]);
  // Escape closes an open transcript, as it closes the app's other drawers.
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => { if (escapeClosesDrawer(e)) setPicked(undefined); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked]);

  if (!run) return <div className="p-10 font-semibold text-fog" role={error ? 'alert' : undefined}>{error ?? 'Reading the result…'}</div>;
  const m = run.manifest;
  const going = runGoing(run.status);
  const skill = testSkill(run.target, Object.keys(m.revisions));
  const done = tasksDone(run.grid);
  const without = m.without === true;
  const notDone = fixWanted(going, run.grid, without);
  const cancel = () => {
    setCancelling(true);
    bridge().api.cancelRun(runId).then(set, (e: unknown) => setFailed(errorText(e))).finally(() => setCancelling(false));
  };

  return (
    <div className="flex h-full">
      <section className={cx('min-w-0 flex-1 overflow-auto pb-10', picked && behindDrawer)} aria-label="Test result" data-without={without || undefined}>
        <PageHeader title={skill ?? m.suite.title} wrap summary={<p className="mt-1 text-[13px] text-fog" data-testid="result-subtitle">{resultSubtitle(m, day)}</p>}>
          {going ? <Button tone="handle" onClick={cancel} disabled={cancelling}>{cancelling ? 'Cancelling…' : 'Cancel'}</Button> : null}
          {notDone && skill && onSkill && fixBlock === null ? <Button tone="primary" onClick={() => onSkill(skill, { fixRun: runId })} data-testid="result-fix">Fix it</Button> : null}
          {notDone && skill && fixBlock ? <span className="text-xs text-grave" data-testid="result-fix-off">Can't fix here <InfoTip label="Why Fix it is off">{fixBlock}</InfoTip></span> : null}
          {skill && onSkill ? <Button tone="ghost" onClick={() => onSkill(skill)}>Open {skill}</Button> : null}
        </PageHeader>
        <div className="space-y-5 px-8">
          <ResultLine run={run} going={going} done={done.text} />
          {failed ? <p role="alert" className="text-sm font-medium text-blood-hot">{failed}</p> : null}
          {run.note ? <p className="text-sm text-fog" role="note" data-testid="run-note">{run.note}</p> : null}
          <Tasks run={run} picked={picked} onPick={setPicked} />
          {!going && run.compare?.comparable && run.compare.changed.length ? (
            <p className="text-xs text-fog" data-testid="run-changed">Changed since last run: {run.compare.changed.map((c) => c.skill).join(', ')}</p>
          ) : null}
          {run.target ? <ScoreOverTime target={run.target} runId={runId} going={going} onRun={onRun} /> : null}
        </div>
      </section>
      {picked ? <Transcript key={`${picked.task}--${picked.attempt}`} runId={runId} task={picked.task} title={run.grid.find((r) => r.task === picked.task)?.title || picked.task} attempt={picked.attempt} criteria={run.criteria} onClose={() => setPicked(undefined)} /> : null}
    </div>
  );
}

/** "2/3 done · vs last run ▲ +1 · $0.77 · 2 min"; while it runs, a live mark and how many tries are done. */
function ResultLine({ run, going, done }: { run: RunView; going: boolean; done: string }) {
  if (going) {
    return (
      <p className="-mt-4 flex flex-wrap items-center gap-x-2 text-sm text-fog" data-testid="result-line">
        <StateMark state="running"><span data-testid="result-status">{runStatusWord(run.status, run.partial)}</span></StateMark>
        <span data-testid="result-progress">{goingLine(run)}</span>
      </p>
    );
  }
  const vs = vsLastRun(run.compare);
  const ended = run.status === 'complete' && !run.partial;
  return (
    <p className="-mt-4 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-lg text-fog tabular-nums" data-testid="result-line">
      {ended ? <span className="font-semibold text-bone" data-testid="result-done">{done}</span>
        : <span className={cx('font-semibold', run.status === 'errored' ? 'text-blood-hot' : 'text-bone')} data-testid="result-status">{runStatusWord(run.status, run.partial)} · {done}</span>}
      {vs && ended ? (
        <span className="inline-flex items-center gap-1 text-sm" data-testid="result-vs" data-move={vs.glyph}>
          <span aria-hidden className="text-grave">·</span>
          <span className={vs.tone === 'blood' ? 'text-blood-hot' : vs.tone === 'bone' ? 'text-bone' : undefined}>{vs.text}</span>
          <InfoTip label="Against the last run"><span data-testid="result-vs-tip">{vs.tip}</span></InfoTip>
        </span>
      ) : null}
      {run.spendUsd !== null ? <span className="text-sm"><span aria-hidden className="text-grave">· </span>{money(run.spendUsd)}</span> : null}
      <span className="text-sm"><span aria-hidden className="text-grave">· </span>{duration(run.seconds)}</span>
    </p>
  );
}

/** Each task, not done first: ✓ or ✗, why it failed, and its tries, each opening its transcript. */
function Tasks({ run, picked, onPick }: { run: RunView; picked: { task: string; attempt: number } | undefined; onPick: (p: { task: string; attempt: number }) => void }) {
  return (
    <Tile className="px-5 py-4" role="region" aria-label="Tasks">
      <Eyebrow>Tasks</Eyebrow>
      <ul className="divide-y divide-line">
        {failuresFirst(run.grid).map((row) => {
          const ok = taskDone(row.cells);
          const ran = row.cells.some((c) => c.outcome === 'pass' || c.outcome === 'fail');
          const why = !ok ? taskWhyLine(row.why) : null;
          const first = rowTrial(row);
          return (
            <li key={row.task} className="flex items-start gap-3 py-2" data-task={row.task} data-done={ok}>
              <span aria-hidden className={cx('w-4 pt-0.5 text-base font-semibold', ok ? 'text-bone' : ran ? 'text-blood-hot' : 'text-grave')}>{ok ? '✓' : ran ? '✗' : '○'}</span>
              <div className="min-w-0 flex-1">
                <button type="button" disabled={first === null} onClick={() => { if (first !== null) onPick({ task: row.task, attempt: first }); }}
                  className="no-drag max-w-full text-left text-sm font-medium break-words text-bone hover:underline disabled:no-underline" title={row.task}>{row.title}</button>
                {why ? <p className="max-w-xl text-xs text-blood-hot" data-testid="task-why">{why}</p> : null}
              </div>
              <div className="flex shrink-0 gap-1" aria-label={`Tries of ${row.title}`}>
                {row.cells.map((c) => {
                  const cell = CELL[c.outcome];
                  const selected = picked?.task === row.task && picked.attempt === c.attempt;
                  return (
                    <button key={c.attempt} type="button" aria-label={`${row.title}, try ${c.attempt}: ${cell.word}`} title={`Try ${c.attempt}: ${cell.word}`}
                      data-cell={`${row.task}--${c.attempt}`} data-outcome={c.outcome} disabled={c.outcome === 'queued' || c.outcome === 'not-run'}
                      onClick={() => onPick({ task: row.task, attempt: c.attempt })}
                      className={cx('h-7 w-7 rounded-lg border text-sm font-semibold', selected ? 'border-bone' : 'border-line hover:border-fog', TONE[cell.tone])}>{cell.glyph}</button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
    </Tile>
  );
}

/** This test's runs, oldest first, as chips: the one on screen marked, runs without the skill said, a new baseline marked where the tasks or agent changed. */
function ScoreOverTime({ target, runId, going, onRun }: { target: NonNullable<RunView['target']>; runId: string; going: boolean; onRun: (id: string) => void }) {
  const [view, setView] = useState<ScoreView>();
  useEffect(() => {
    let stopped = false;
    bridge().api.scores(target).then((v) => { if (!stopped) setView(v); }, () => {});
    return () => { stopped = true; };
  }, [target, going]);
  const chips = view ? scoreChips(view, runId, day) : [];
  if (chips.length < 2) return null;
  return (
    <section role="region" aria-label="Score over time">
      <h2 className="mb-2 text-[13px] font-medium text-fog">Score over time <span className="text-grave">· tries passed</span></h2>
      <ol className="flex flex-wrap items-center gap-1.5">
        {chips.map((c) => (
          <li key={c.run} className="flex items-center gap-1.5">
            {c.baseline ? <span className="text-[11px] text-grave" data-testid="score-baseline">new baseline</span> : null}
            <button type="button" data-point={c.run} data-hollow={c.hollow} aria-current={c.current || undefined} onClick={() => { if (!c.current) onRun(c.run); }}
              className={cx('no-drag inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs tabular-nums', c.current ? 'border-bone text-bone' : 'border-line text-fog hover:border-fog', c.hollow && 'border-dashed')}>
              <Glyph mark={c.mark} />{c.text}{c.without ? <span className="text-fog" data-testid="score-without">{WITHOUT_WORD}</span> : null}<span className="text-grave">{c.date}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * A try's transcript: a summary card on top (the verdict, time, cost, why, the judge's grades and the code checks),
 * the sandbox's setup folded into one row, then the timeline as tool rows with a time gutter. A live try follows its end.
 */
function Transcript({ runId, task, title, attempt, criteria, onClose }: { runId: string; task: string; title: string; attempt: number; criteria: Record<string, string>; onClose: () => void }) {
  const live = (v: TrialView) => v.outcome === 'running' || v.outcome === 'queued';
  const { value: t, error } = usePoll<TrialView>(() => bridge().api.trial({ runId, task, attempt }), live);
  const [setupOpen, setSetupOpen] = useState(false);
  const drawer = useDrawerFocus();
  const line = t ? timeline(t.events, t.startedAt, t.outcome) : null;
  const going = t ? live(t) : false;
  return (
    <aside ref={drawer} tabIndex={-1} className={cx(drawerClass('w-[520px]'), 'overflow-hidden! outline-none')} aria-label="Transcript">
      <div className="drag h-10 shrink-0" />
      <div className="flex shrink-0 items-start justify-between gap-3 px-6 pb-3">
        <div className="min-w-0">
          <Eyebrow className="mb-0.5">Transcript</Eyebrow>
          <h2 className="text-[15px] leading-[22px] font-semibold break-words">{title} · try {attempt}</h2>
        </div>
        <DrawerClose onClose={onClose} label="Close transcript" />
      </div>
      {error ? <p role="alert" className="px-6 text-sm font-medium text-blood-hot">{error}</p> : null}
      {t && line ? (
        <ChatLog label="Transcript of the try" className="min-h-0 flex-1 [&_.chat-col]:max-w-none [&_.chat-col]:px-6 [&_.chat-col]:pb-8">
          <div className="space-y-3 rounded-xl border border-line bg-ink/40 p-4" data-testid="trial-card">
            <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-fog tabular-nums" data-testid="trial-summary">
              <span className={cx('text-xl font-semibold capitalize', t.outcome === 'pass' ? 'text-bone' : t.outcome === 'fail' || t.outcome === 'errored' ? 'text-blood-hot' : 'text-fog')}>{t.outcome === 'fail' ? 'Failed' : CELL[t.outcome].word}</span>
              <span className="text-grave">{duration(t.seconds)} · {money(t.costUsd)}</span>
            </p>
            {t.reason ? <p className="text-[13px] text-fog">{t.reason}</p> : null}
            {t.grades.length ? (
              <ul className="space-y-1.5 text-[13px]" aria-label="Grades">
                {t.grades.map((g) => (
                  <li key={`${g.grader}-${g.criterion}`} data-grade={g.criterion}>
                    <span className="font-medium text-bone">{gradeLabel(g.criterion, criteria)}: {g.score === 'unknown' ? 'can\'t tell' : `${g.score} / 4`}</span> <span className="text-fog">· {g.why}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {t.codeChecks.length ? (
              <ul className="space-y-0.5 text-[13px]" aria-label="Code checks">
                {t.codeChecks.map((c) => <li key={c.check}><span className={cx('font-medium', c.passed ? 'text-bone' : 'text-blood-hot')}>{c.passed ? '✓' : '✗'} {CHECK_LABEL[c.check]}</span> <span className="text-fog">· {c.detail}</span></li>)}
              </ul>
            ) : null}
          </div>
          {line.setup ? (
            <div className="mt-4" data-testid="trial-setup">
              <button type="button" className="chat-fold-button no-drag" aria-expanded={setupOpen} onClick={() => setSetupOpen(!setupOpen)}>
                <ChatIcon name="chevron" size={12} className="chat-chevron" />{line.setup.line}
              </button>
              <div className="fold" data-open={setupOpen || undefined} inert={!setupOpen}>
                <div><ul className="space-y-1 py-1 pl-[18px] text-xs text-grave">{line.setup.steps.map((s, i) => <li key={i} className="selectable">{s}</li>)}</ul></div>
              </div>
            </div>
          ) : null}
          <ol className="chat-tools selectable mt-2" aria-label="Timeline">
            {/* The judge's grades are on the card above: the timeline doesn't say them twice. */}
            {line.rows.filter((e) => e.kind !== 'grade' || t.grades.length === 0).map((e, i) => (
              <ToolRow key={i} icon={e.icon} title={e.text} tone={e.tone} gutter={e.at} event={e.kind} failed={e.tone === 'blood'} prose={e.kind === 'agent'}>
                {e.detail ? <span className="block font-sans text-xs whitespace-pre-wrap text-grave">{e.detail}</span> : null}
              </ToolRow>
            ))}
          </ol>
          {going ? <WorkingLine since={t.startedAt} /> : null}
        </ChatLog>
      ) : null}
    </aside>
  );
}
