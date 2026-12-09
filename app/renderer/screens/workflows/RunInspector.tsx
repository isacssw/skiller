import { useEffect, useState } from 'react';
import type { RunView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Badge, Button, DrawerClose, Eyebrow, ProposeDialog, Tile, cx, drawerClass, failedTasks, fixGoal, useDrawerFocus } from '../../ui/index.ts';
import { ALL_CHECKS, baselineOff, changedLabel } from './compare.logic.ts';
import { completionText, gradedText, pct, rev, rubricText, verdictWord, whereRan } from './scores.logic.ts';

const GLYPH = { pass: '✓', fail: '✗', errored: '!', running: '…', queued: '○', cancelled: '–', 'not-run': '○' } as const;

const ago = (iso: string): string => {
  const h = Math.round((Date.now() - Date.parse(iso)) / 3_600_000);
  return h < 1 ? 'just now' : h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

/**
 * A run picked on the score strip: where it ran, its counts, the compare with the previous comparable run, its tasks.
 * `team` names the team for a run on its server: read from there, read-only (its transcripts are under Team deep checks).
 */
export function RunInspector({ runId, team, onClose, onOpenRun, baseline, onBaseline, onSkill, onSkillHistory }: {
  runId: string; team?: string | undefined; onClose: () => void; onOpenRun?: ((id: string, trial?: { task: string; attempt: number }) => void) | undefined;
  /** The suite's baseline run, and how to make this run it (this Mac's runs only). */
  baseline?: string | null; onBaseline?: (runId: string) => void;
  /** Opens a skill's drawer on Content, where the agent's proposal shows. Absent for a team run. */
  onSkill?: ((name: string) => void) | undefined;
  /** Opens a skill's drawer on History: what changed in it. Absent for a team run. */
  onSkillHistory?: ((name: string) => void) | undefined;
}) {
  const drawer = useDrawerFocus();
  const [run, setRun] = useState<RunView>();
  const [error, setError] = useState<string>();
  const [fixing, setFixing] = useState(false);
  useEffect(() => {
    setRun(undefined);
    (team ? bridge().api.teamRun(runId) : bridge().api.run(runId)).then(setRun, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [runId, team]);
  const m = run?.manifest;
  const p = run?.score;
  const c = run?.compare;
  return (
    <aside ref={drawer} tabIndex={-1} className={cx(drawerClass('w-[380px]'), 'outline-none bg-void')} aria-label="Run inspector">
      <div className="drag h-10 shrink-0" />
      <div className="space-y-4 px-6 pb-8">
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        {!run || !m ? <p className="text-sm text-fog">Reading the run…</p> : (
          <>
            <div className="flex items-start justify-between gap-2">
              <div>
                <Eyebrow className="mb-0.5"><span data-testid="inspector-where">Run #{m.number} · {whereRan(m.host, team)} · {ago(m.createdAt)}</span></Eyebrow>
                <h2 className="text-2xl font-semibold" data-testid="inspector-headline">{p ? `${completionText(p)} passed · rubric ${rubricText(p)}` : 'Running'}</h2>
                <p className="text-xs text-fog" data-testid="inspector-counts">
                  {run.counts.scheduled} scheduled · {run.counts.completed} finished · {run.counts.failed} failed · {run.counts.infraErrors} errored
                </p>
              </div>
              <DrawerClose onClose={onClose} label="Close run inspector" />
            </div>
            {p ? (
              <Tile className="space-y-1 px-4 py-3 text-xs">
                <div className="flex items-center gap-2"><Badge tone={p.verdict === 'fail' ? 'blood' : p.verdict === 'pass' ? 'handle' : 'outline'}>{verdictWord(p)}</Badge><span className="text-fog">suite v{p.suite.version} · {m.agent}{m.model ? ` · ${m.model}` : ''}</span></div>
                {p.why ? <p className="text-fog" data-testid="inspector-why">{p.why}</p> : null}
                {onBaseline ? (() => {
                  const off = baselineOff({ status: p.status, counts: m.scope === 'all' && p.completion.ran * 2 >= p.completion.scheduled }, baseline === runId);
                  return (
                    <div className="flex items-center gap-2 pt-1">
                      {baseline === runId ? <Badge tone="outline">baseline</Badge> : null}
                      <Button size="sm" tone="handle" disabled={off !== null} title={off ?? 'Compare later runs against this one'} onClick={() => onBaseline(runId)}>Use as baseline</Button>
                      {off && baseline !== runId ? <span className="text-grave">{off}</span> : null}
                    </div>
                  );
                })() : null}
                <p className="text-fog" data-testid="inspector-all-checks">{ALL_CHECKS}: {completionText(p)}</p>
                <p className="text-fog" data-testid="inspector-rubric">Rubric: {gradedText(p)}</p>
                {p.passAt3 !== null || p.passHat3 !== null ? <p className="text-fog" data-testid="inspector-passk">pass@3 {pct(p.passAt3)} · pass^3 {pct(p.passHat3)}</p> : null}
              </Tile>
            ) : null}
            {c ? (
              <Tile className="space-y-1.5 px-4 py-3 text-xs" role="region" aria-label="Compare">
                {c.comparable ? (
                  <>
                    <Eyebrow className="mb-0">vs run #{c.with.number} (same cohort{c.with.status === 'complete' ? '' : `, ${c.with.status}`})</Eyebrow>
                    <p className="text-bone" data-testid="compare-changed">
                      {c.changed.length ? <>Changed: {c.changed.map((x, i) => (
                        <span key={x.skill} title={`Revision ${rev(x.from)} → ${rev(x.to)}`}>
                          {i ? ', ' : ''}
                          {onSkillHistory ? <button type="button" className="font-medium underline decoration-line-strong underline-offset-2 hover:decoration-bone" onClick={() => onSkillHistory(x.skill)}>{changedLabel(x)}</button> : <b>{changedLabel(x)}</b>}
                        </span>
                      ))}</> : 'No skill changed revision.'}
                    </p>
                    <p className="text-fog" data-testid="compare-numbers">
                      {ALL_CHECKS} {c.was.completion.passed}/{c.was.completion.ran} → {p?.completion.passed}/{p?.completion.ran} · rubric {c.was.rubric.score ?? '—'} → {p?.rubric.score ?? '—'}
                    </p>
                    <Eyebrow className="mt-2 mb-0">Flipped tasks ({c.flipped.length})</Eyebrow>
                    {c.flipped.length === 0 ? <p className="text-grave">None.</p> : (
                      <ul className="space-y-1">
                        {c.flipped.map((f) => (
                          <li key={f.task} className="flex items-center gap-2" data-flipped={f.task}>
                            <Badge tone={f.to === 'pass' ? 'handle' : 'blood'}>{f.to === 'pass' ? 'PASS' : 'FAIL'}</Badge>
                            <span className="font-medium text-bone">{f.task}</span>
                            <span className="ml-auto text-fog tabular-nums">{f.now.passed}/{f.now.ran} (was {f.was.passed}/{f.was.ran})</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : <p className="font-semibold text-fog" data-testid="compare-none">{c.reason}</p>}
              </Tile>
            ) : null}
            <div role="region" aria-label="Tasks">
              <Eyebrow>Tasks · ✓ pass · ✗ fail · ! errored</Eyebrow>
              <ul className="space-y-2">
                {run.grid.map((row) => {
                  const failed = row.cells.some((x) => x.outcome === 'fail');
                  return (
                    <li key={row.task} className="rounded-xl border border-line px-3 py-2 text-xs" data-task-row={row.task}>
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate font-medium text-bone" title={row.title}>{row.task}</span>
                        {row.cells.map((x) => (
                          <button key={x.attempt} type="button" disabled={!onOpenRun || x.outcome === 'not-run' || x.outcome === 'queued'}
                            aria-label={`Open transcript of ${row.task} trial ${x.attempt}: ${x.outcome}`}
                            onClick={() => onOpenRun?.(runId, { task: row.task, attempt: x.attempt })}
                            className={cx('h-6 w-6 rounded-md border border-line font-semibold hover:border-fog', x.outcome === 'fail' || x.outcome === 'errored' ? 'text-blood-hot' : x.outcome === 'pass' ? 'text-bone' : 'text-grave')}>
                            {GLYPH[x.outcome]}
                          </button>
                        ))}
                      </div>
                      {failed ? <p className="mt-1 text-grave">Task failed; stage unknown: the trial's artifacts don't name the stage.</p> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
            {onSkill && failedTasks(run.grid).length > 0 ? <Button onClick={() => setFixing(true)}>Ask the agent to propose a fix…</Button> : null}
            {onOpenRun ? <Button tone="handle" onClick={() => onOpenRun(runId)}>Open transcripts</Button> : <p className="text-xs text-fog">Ran on {team}: its transcripts are under Team deep checks.</p>}
            {fixing && onSkill ? <ProposeDialog skills={Object.keys(m.revisions)} runId={runId} goal={fixGoal(m.number, run.grid)} onClose={() => setFixing(false)} onStarted={(p) => onSkill(p.skill)} /> : null}
          </>
        )}
      </div>
    </aside>
  );
}
