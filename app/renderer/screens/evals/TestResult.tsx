import { useEffect, useState } from 'react';
import type { RunView, ScoreView, TrialView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Count, useLanded, InfoTip, Icon, LiveDot, PageHeader, Skeleton, Working, behindDrawer, cx, day, drawerClass, errorText, escapeClosesDrawer, useDrawerFocus, ChatIcon, ChatLog, ToolRow, WorkingLine, timeline } from '../../ui/index.ts';
import { CELL, CHECK_LABEL, WITHOUT_WORD, duration, failuresFirst, fixOff, fixWanted, gradeLine, labelSide, setupWords, tryTitle, liveSteps, money, resultSubtitle, rowTrial, runGoing, runStatusWord, scoreChips, taskDone, taskLine, taskMeta, taskWhyLine, tasksDone, testSkill, vsLastRun, type ScoreChip } from './evals.logic.ts';
import { usePoll } from './usePoll.ts';

const TONE = { bone: 'text-bone', blood: 'text-blood-hot', fog: 'text-fog', grave: 'text-grave' } as const;
const DOT = { bone: 'bg-bone', blood: 'bg-blood-hot', fog: 'bg-fog', grave: 'border border-line-strong' } as const;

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

  if (!run) {
    return error ? <p className="p-10 text-sm font-medium text-blood-hot" role="alert">{error}</p> : (
      <div className="max-w-4xl space-y-6 px-8 pt-12" aria-busy="true" aria-label="Reading the result">
        <Skeleton className="w-48 [&>span]:h-6" />
        <Skeleton lines={2} className="w-80" />
        <Skeleton className="w-full [&>span]:h-40 [&>span]:rounded-xl" />
      </div>
    );
  }
  const m = run.manifest;
  const going = runGoing(run.status);
  const skill = testSkill(run.target, Object.keys(m.revisions));
  const without = m.without === true;
  const notDone = fixWanted(going, run.grid, without);
  const cancel = () => {
    setCancelling(true);
    bridge().api.cancelRun(runId).then(set, (e: unknown) => setFailed(errorText(e))).finally(() => setCancelling(false));
  };

  return (
    // Clipped: the transcript slides in from 8 px right, and Chromium keeps that as overflow after the slide ends.
    <div className="flex h-full overflow-hidden">
      <section className={cx('min-w-0 flex-1 overflow-auto pb-12', picked && behindDrawer)} aria-label="Test result" data-without={without || undefined}>
        {/* One centred column, capped near 880 px: the actions end where the tasks end, never far right over empty space. */}
        <div className="mx-auto w-full max-w-[944px]">
        <PageHeader title={skill ?? m.suite.title} wrap summary={<p className="mt-1 text-xs text-grave" data-testid="result-subtitle">{resultSubtitle(m, day)}</p>}>
          {going ? <Button tone="handle" onClick={cancel} disabled={cancelling}>{cancelling ? 'Cancelling…' : 'Cancel'}</Button> : null}
          {notDone && skill && onSkill && fixBlock === null ? <Button tone="primary" onClick={() => onSkill(skill, { fixRun: runId })} data-testid="result-fix">Fix it</Button> : null}
          {notDone && skill && fixBlock ? <span className="text-xs text-grave" data-testid="result-fix-off">Can't fix here <InfoTip label="Why Fix it is off">{fixBlock}</InfoTip></span> : null}
          {skill && onSkill ? <Button tone="ghost" onClick={() => onSkill(skill)}>Open {skill}</Button> : null}
        </PageHeader>
        <div className="space-y-6 px-8">
          <Verdict run={run} going={going} />
          {failed ? <p role="alert" className="text-sm font-medium text-blood-hot">{failed}</p> : null}
          {run.note ? <p className="text-[13px] text-fog" role="note" data-testid="run-note">{run.note}</p> : null}
          <Tasks run={run} picked={picked} onPick={setPicked} />
          {!going && run.compare?.comparable && run.compare.changed.length ? (
            <p className="text-xs text-grave" data-testid="run-changed">Changed since last run: {run.compare.changed.map((c) => c.skill).join(', ')}</p>
          ) : null}
          {run.target ? <ScoreOverTime target={run.target} runId={runId} going={going} onRun={onRun} /> : null}
        </div>
        </div>
      </section>
      {picked ? <Transcript key={`${picked.task}--${picked.attempt}`} runId={runId} task={picked.task} title={run.grid.find((r) => r.task === picked.task)?.title || picked.task} attempt={picked.attempt} tries={run.grid.find((r) => r.task === picked.task)?.cells.length ?? 1} criteria={run.criteria} onClose={() => setPicked(undefined)} /> : null}
    </div>
  );
}

/** The verdict as the hero: "2/3 done" large with one pass or fail mark, then vs last run, spend and time. While it runs, the agent at work and how far it got. */
function Verdict({ run, going }: { run: RunView; going: boolean }) {
  const done = tasksDone(run.grid);
  // The cut, once: when the run you watched here finishes. An old run opens still.
  // A cancelled or failed run lands quietly: only a finished one gets the cut.
  const cut = useLanded(going ? run.manifest.id : undefined, run.status === 'complete' ? run.manifest.id : undefined);
  // The clock ticks every second between polls, from when the run started; never behind what the run itself says.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!going) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [going]);
  const elapsed = Math.max(run.seconds, now === null ? 0 : (now - Date.parse(run.manifest.createdAt)) / 1000);
  if (going) {
    return (
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2" data-testid="result-line">
        {/* How far it got, said once: tasks done so far, the tries behind it on the attribute a drive reads. */}
        <p className="text-[44px] leading-none font-semibold tracking-[-0.03em] text-grave tabular-nums" data-testid="result-progress"
          data-tries={run.counts.completed + run.counts.infraErrors} aria-label={`${done.done} of ${done.of} done`}>{done.done}<span className="text-line-strong">/</span>{done.of}</p>
        {/* The run's one clock: hidden under 3 s, then "4s", "1m 05s". Its rows say what each try does, not a second clock. */}
        <p className="flex flex-wrap items-center gap-x-2 pb-1 text-[13px] text-fog tabular-nums">
          <Working className="text-[13px]" elapsed={elapsed * 1000}><span data-testid="result-status">{runStatusWord(run.status, run.partial)}</span></Working>
        </p>
      </div>
    );
  }
  const vs = vsLastRun(run.compare);
  const ended = run.status === 'complete' && !run.partial;
  const all = done.of > 0 && done.done === done.of;
  const fail = !all;
  return (
    <div className={cx('cut -mx-3 -my-2 flex flex-wrap items-end gap-x-6 gap-y-3 rounded-xl px-3 py-2', !cut && 'rise-in')} data-cut={cut || undefined} data-tone={fail ? 'miss' : 'pass'} data-testid="result-line">
      <div className="flex items-center gap-4">
        <span aria-hidden className={cx('cut-stamp grid size-10 shrink-0 place-items-center rounded-full border text-lg font-semibold', fail ? 'border-blood/50 bg-blood-soft text-blood-hot' : 'border-line-strong bg-ink text-bone')}>{fail ? '✗' : '✓'}</span>
        {ended ? (
          <p className="cut-part relative flex items-baseline gap-2" data-testid="result-done">
            {/* A miss keeps its blood nick under the number (drawn in by the cut when you watched it land). */}
            <span className={cx('relative text-[44px] leading-none font-semibold tracking-[-0.03em] tabular-nums', fail ? 'text-blood-hot' : 'text-bone')}><Count value={done.done} enter={cut} />/{done.of}
              {fail ? <span aria-hidden className="nick absolute inset-x-0 -bottom-1.5" /> : null}
            </span>{' '}
            <span className="text-[15px] font-medium text-fog">done</span>
          </p>
        ) : (
          <p className="flex flex-col gap-1">
            <span className="flex items-baseline gap-2">
              <span className="text-[44px] leading-none font-semibold tracking-[-0.03em] text-fog tabular-nums">{done.done}/{done.of}</span>
              <span className="text-[15px] font-medium text-fog">done</span>
            </span>
            <span className={cx('text-[13px] font-medium', run.status === 'errored' ? 'text-blood-hot' : 'text-fog')} data-testid="result-status">{runStatusWord(run.status, run.partial)} · {done.text}</span>
          </p>
        )}
      </div>
      <dl className="cut-part flex flex-wrap items-center gap-x-5 gap-y-1 pb-1 text-[13px] tabular-nums" style={{ '--d': '120ms' }}>
        {vs && ended ? (
          <div className="inline-flex items-center gap-2.5" data-testid="result-vs" data-move={vs.glyph}>
            <dt className="sr-only">Against the last run</dt>
            <dd className={vs.tone === 'blood' ? 'text-blood-hot' : vs.tone === 'bone' ? 'text-bone' : 'text-fog'}>{vs.text}</dd>
            <InfoTip label="Against the last run"><span data-testid="result-vs-tip">{vs.tip}</span></InfoTip>
          </div>
        ) : null}
        {/* Numbers speak for themselves: the labels are for a screen reader. */}
        {run.spendUsd !== null ? <div className="flex items-baseline"><dt className="sr-only">Spend</dt><dd className="text-fog">{money(run.spendUsd)}</dd></div> : null}
        <div className="flex items-baseline"><dt className="sr-only">Time</dt><dd className="text-fog">{duration(run.seconds)}</dd></div>
      </dl>
    </div>
  );
}

/**
 * Each task, not done first: one mark, its title, one quiet meta line (time · cost · Judge 3/4, or why it failed),
 * and a › to its transcript. A running task says Working and its clock; several tries show as chips that open each one.
 */
function Tasks({ run, picked, onPick }: { run: RunView; picked: { task: string; attempt: number } | undefined; onPick: (p: { task: string; attempt: number }) => void }) {
  return (
    <section role="region" aria-label="Tasks">
      <h2 className="sr-only">Tasks</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
        {failuresFirst(run.grid).map((row) => {
          const ok = taskDone(row.cells);
          const ran = row.cells.some((c) => c.outcome === 'pass' || c.outcome === 'fail');
          const runningCell = row.cells.find((c) => c.outcome === 'running');
          const why = !ok && ran ? taskWhyLine(row.why) : null;
          const meta = taskMeta(row.cells);
          const first = rowTrial(row);
          const mark = ok ? { glyph: '✓', cls: 'text-bone' } : ran ? { glyph: '✗', cls: 'text-blood-hot' } : null;
          // One try: the whole row opens it, and the mark says how it went. Several: each try is a chip of its own.
          const only = row.cells.length === 1 ? row.cells[0] : undefined;
          const status = runningCell ? null : meta ?? (ran ? null : taskLine(row.cells));
          // The running try opens under its row by itself: its newest steps, live.
          const live = runningCell ? <LiveSteps runId={run.manifest.id} task={row.task} attempt={runningCell.attempt} /> : null;
          const lines = (
            <>
              <span className="block text-[13px] leading-5 font-medium break-words text-bone">{row.title}</span>
              {why ? <span className="mt-0.5 block max-w-xl text-xs text-blood-hot" data-testid="task-why">{why}</span> : null}
              {status ? <span className="mt-0.5 block text-xs text-grave tabular-nums" data-testid="task-meta">{status}</span> : null}
            </>
          );
          const markEl = (
            <span aria-hidden className={cx('grid h-5 w-4 shrink-0 place-items-center text-[15px] font-semibold', mark?.cls)}>
              {mark ? <span key={mark.glyph} className="rise-in">{mark.glyph}</span> : runningCell ? <LiveDot /> : <span className="size-1.5 rounded-full border border-line-strong" />}
            </span>
          );
          const selected = picked?.task === row.task;
          return (
            <li key={row.task} className="group/task" data-task={row.task} data-done={ok}
              data-cell={only ? `${row.task}--${only.attempt}` : undefined} data-outcome={only?.outcome}>
              {only ? (<>
                <button type="button" disabled={first === null} aria-label={row.title} title={row.task} aria-current={selected || undefined}
                  onClick={() => { if (first !== null) onPick({ task: row.task, attempt: first }); }}
                  className={cx('no-drag flex w-full items-start gap-3 px-4 py-3 text-left transition-colors enabled:hover:bg-ink disabled:cursor-default', selected && 'bg-ink')}>
                  {markEl}
                  <span className="min-w-0 flex-1">{lines}</span>
                  {first === null ? null : <span aria-hidden className="self-center text-[15px] text-grave transition-transform group-hover/task:translate-x-0.5 group-hover/task:text-bone">›</span>}
                </button>
                {live ? <div className="rise-in px-4 pb-3 -mt-1.5">{live}</div> : null}
              </>) : (
                <div className="flex items-start gap-3 px-4 py-3">
                  {markEl}
                  <div className="min-w-0 flex-1">
                    <button type="button" disabled={first === null} onClick={() => { if (first !== null) onPick({ task: row.task, attempt: first }); }}
                      className="no-drag max-w-full rounded text-left hover:underline disabled:no-underline" aria-label={row.title} title={row.task}>
                      <span className="text-[13px] leading-5 font-medium break-words text-bone">{row.title}</span>
                    </button>
                    {why ? <p className="mt-0.5 max-w-xl text-xs text-blood-hot" data-testid="task-why">{why}</p> : null}
                    {status ? <p className="mt-0.5 text-xs text-grave tabular-nums" data-testid="task-meta">{status}</p> : null}
                    {live ? <div className="rise-in -ml-7">{live}</div> : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1" aria-label={`Tries of ${row.title}`}>
                    {row.cells.map((c) => {
                      const cell = CELL[c.outcome];
                      const on = picked?.task === row.task && picked.attempt === c.attempt;
                      return (
                        <button key={c.attempt} type="button" aria-label={`${row.title}, try ${c.attempt}: ${cell.word}`} title={`Try ${c.attempt}: ${cell.word}`}
                          data-cell={`${row.task}--${c.attempt}`} data-outcome={c.outcome} disabled={c.outcome === 'queued' || c.outcome === 'not-run'}
                          onClick={() => onPick({ task: row.task, attempt: c.attempt })}
                          className={cx('no-drag inline-flex h-6 min-w-6 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium tabular-nums transition-colors disabled:cursor-default',
                            on ? 'border-bone bg-ink-hot text-bone' : 'border-line text-fog enabled:hover:border-line-strong enabled:hover:text-bone')}>
                          {c.outcome === 'running' ? <LiveDot className="size-1.5" /> : <span key={c.outcome} aria-hidden className={cx('rise-in size-1.5 rounded-full', DOT[cell.tone])} />}
                          {c.attempt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * What a running try does now, opened under its row by itself: its newest steps as tool rows, the newest shining.
 * Before the agent has done anything, the first setup step stands in, so the row never sits on a bare "Starting".
 * The run's one clock is in the verdict above: no second one here.
 */
function LiveSteps({ runId, task, attempt }: { runId: string; task: string; attempt: number }) {
  // The row turns running a moment before the try writes its first step: until then there is no try to read, so keep asking.
  const { value: t } = usePoll<TrialView | null>(() => bridge().api.trial({ runId, task, attempt }).catch(() => null), (v) => v === null || v.outcome === 'running' || v.outcome === 'queued', 400);
  const steps = t ? liveSteps(t.events, t.startedAt) : [];
  return (
    <ol className="chat-tools mt-1.5 pl-7" aria-label="What it does now" data-testid="task-live" aria-live="polite">
      {steps.length ? steps.map((r, i) => (
        <ToolRow key={r.key} icon={r.icon} title={r.text} tone={r.tone} event={r.kind} open={i === steps.length - 1} />
      )) : <ToolRow icon="setup" title="Starting" tone="quiet" event="setup" open />}
    </ol>
  );
}

/** This test's runs, oldest first, as points on a line: the one on screen marked and labelled, runs without the skill said, a new baseline drawn where the tasks or agent changed. */
function ScoreOverTime({ target, runId, going, onRun }: { target: NonNullable<RunView['target']>; runId: string; going: boolean; onRun: (id: string) => void }) {
  const [view, setView] = useState<ScoreView>();
  const { kind, id } = target;
  useEffect(() => {
    let stopped = false;
    bridge().api.scores({ kind, id }).then((v) => { if (!stopped) setView(v); }, () => {});
    return () => { stopped = true; };
  }, [kind, id, going]);
  const chips = view ? scoreChips(view, runId, day) : [];
  if (chips.length < 2) return null;
  const n = chips.length;
  // Each point's place in the plot, in percent: left to right, oldest first; 100% tries passed at the top.
  const x = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
  const y = (c: ScoreChip) => 100 - c.ratio * 100;
  const line = chips.map((c, i) => `${x(i)},${y(c)}`).join(' ');
  return (
    <section role="region" aria-label="Score over time">
      <h2 className="mb-2 text-xs font-medium text-grave">Score over time <span className="font-normal">· tries passed</span></h2>
      <div className="rounded-xl border border-line bg-panel px-4 pt-3 pb-2">
        <div className="relative ml-9 mr-3 mt-8 mb-1 h-28">
          {/* The axis: 100%, 50% and 0 of tries passed, as hairlines. */}
          {[0, 50, 100].map((t) => (
            <div key={t} aria-hidden className="absolute inset-x-0 border-t border-line" style={{ top: `${t}%` }}>
              <span className="absolute -left-9 -translate-y-1/2 text-[11px] text-grave tabular-nums">{100 - t}%</span>
            </div>
          ))}
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
            <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" className="text-fog/60" />
          </svg>
          {chips.map((c, i) => (c.baseline ? (
            <div key={`b-${c.run}`} aria-hidden className="absolute -top-2 bottom-0 border-l border-dashed border-line-strong" style={{ left: `${(x(Math.max(0, i - 1)) + x(i)) / 2}%` }} />
          ) : null))}
          <ol className="absolute inset-0">
            {chips.map((c, i) => <Point key={c.run} chip={c} side={labelSide(i, n)} left={x(i)} top={y(c)} onOpen={() => { if (!c.current) onRun(c.run); }} />)}
          </ol>
        </div>
        <div className="relative ml-9 mr-3 h-6 text-[11px] text-grave tabular-nums">
          {chips.map((c, i) => (c.baseline ? (
            <span key={`b-${c.run}`} data-testid="score-baseline" className="absolute top-1 -translate-x-1/2 whitespace-nowrap" style={{ left: `${(x(Math.max(0, i - 1)) + x(i)) / 2}%` }}>new baseline</span>
          ) : null))}
          {chips.some((c) => c.baseline) ? null : <>
            <span className="absolute top-1 left-0 -translate-x-1/4">{chips[0]?.date}</span>
            <span className="absolute top-1 right-0 translate-x-1/4">{chips[n - 1]?.date}</span>
          </>}
        </div>
      </div>
    </section>
  );
}

/** One run on the line: a 24 px target with a dot (hollow when it stopped early, ✗ colour when it failed), its label shown when it is the one on screen, on hover or focus. */
function Point({ chip: c, side, left, top, onOpen }: { chip: ScoreChip; side: 'start' | 'middle' | 'end'; left: number; top: number; onOpen: () => void }) {
  const tone = c.mark.tone === 'blood' ? 'border-blood-hot bg-blood-hot' : c.current ? 'border-bone bg-bone' : 'border-fog bg-fog';
  return (
    <li className="absolute" style={{ left: `${left}%`, top: `${top}%` }}>
      <button type="button" data-point={c.run} data-hollow={c.hollow} aria-current={c.current || undefined} onClick={onOpen}
        aria-label={`${c.date}: ${c.text} tries passed${c.without ? `, ${WITHOUT_WORD}` : ''}${c.hollow ? ', stopped early' : ''}`}
        className="no-drag group absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full">
        <span aria-hidden className={cx('block rounded-full border-2 transition-transform duration-150 group-hover:scale-125', c.current ? 'size-3 ring-4 ring-bone/15' : 'size-2.5', tone, c.hollow && 'bg-panel', c.without && 'rounded-[2px] rotate-45')} />
        <span className={cx('pointer-events-none absolute bottom-full mb-1.5 flex items-center gap-1.5 rounded-md border border-line-strong bg-ink px-2 py-0.5 text-[11px] whitespace-nowrap text-bone tabular-nums shadow-lg',
          side === 'start' ? 'left-0' : side === 'end' ? 'right-0' : 'left-1/2 -translate-x-1/2',
          c.current ? 'visible' : 'invisible group-hover:visible group-focus-visible:visible')}>
          <span aria-hidden className={TONE[c.mark.tone]}>{c.mark.glyph}</span>{c.text}
          {c.without ? <span className="text-fog" data-testid="score-without">{WITHOUT_WORD}</span> : null}
          <span className="text-grave">{c.date}</span>
        </span>
      </button>
    </li>
  );
}


/**
 * A try's transcript: a summary card on top (the verdict, time, cost, why, the judge's grades and the code checks),
 * the sandbox's setup folded into one row, then the timeline as tool rows with a time gutter. A live try follows its end.
 */
function Transcript({ runId, task, title, attempt, tries, criteria, onClose }: { runId: string; task: string; title: string; attempt: number; tries: number; criteria: Record<string, string>; onClose: () => void }) {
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
          <h2 className="text-[15px] leading-[22px] font-semibold break-words">{tryTitle(title, attempt, tries)}</h2>
        </div>
        {/* ✕ or Esc at every width: the breadcrumb is the one way back, so no second ← Back beside it. */}
        <button type="button" onClick={onClose} aria-label="Close transcript" aria-keyshortcuts="Escape" title="Close (Esc)"
          className="no-drag grid size-7 shrink-0 place-items-center rounded-lg text-grave hover:bg-ink hover:text-bone"><Icon name="close" /></button>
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
                {t.grades.map((g) => {
                  const l = gradeLine(g, criteria);
                  return (
                    <li key={`${g.grader}-${g.criterion}`} data-grade={g.criterion}>
                      <span className="font-medium text-bone tabular-nums">{l.head}</span>{l.why ? <span className="text-fog"> · {l.why}</span> : null}
                    </li>
                  );
                })}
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
                <ChatIcon name="chevron" size={12} className="chat-chevron" />{setupWords(line.setup.line)}
              </button>
              <div className="fold" data-open={setupOpen || undefined} inert={!setupOpen}>
                <div><ul className="space-y-1 py-1 pl-[18px] text-xs text-grave">{line.setup.steps.map((s, i) => <li key={i} className="selectable">{s}</li>)}</ul></div>
              </div>
            </div>
          ) : null}
          <ol className="chat-tools selectable mt-2" aria-label="Timeline">
            {/* The judge's grades are on the card above: the timeline doesn't say them twice. */}
            {line.rows.filter((e) => e.kind !== 'grade' || t.grades.length === 0).map((e, i) => (
              <ToolRow key={i} icon={e.icon} title={e.text} tone={e.tone} gutter={e.at} event={e.kind} failed={e.tone === 'blood'} prose={e.kind === 'agent'} wrap={e.kind === 'network'}>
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
