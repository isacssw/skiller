import { useEffect, useState } from 'react';
import type { CheckSummary, EvalsView, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { LiveDot, PageHeader, Skeleton, Tile, WORDS, arrowFocus, cx, when } from '../../ui/index.ts';
import type { EvalOpen } from '../../shell/nav.logic.ts';
import { historyRows, historyTest, money, runGoing, testsSummary, waitingDrafts, type HistoryRow, type Mark } from './evals.logic.ts';
import { TeamEvals } from './TeamEvals.tsx';
import { TestResult } from './TestResult.tsx';
import { usePoll } from './usePoll.ts';

type OnSkill = (name: string, options?: { suiteId?: string; fixRun?: string }) => void;

/** Tests: what runs now, drafts waiting, spend, and every result across skills; one result opens full width. */
export function EvalsScreen({ open: initial, team, onTeam, onSkill, onPlace }: {
  open?: EvalOpen | undefined; team?: TeamView | undefined; onTeam: () => void;
  /** Opens a skill's Test tab: on a draft (`suiteId`), or starting Fix it on a run (`fixRun`). */
  onSkill?: OnSkill;
  /** Whether the list or one result is on screen, for the view bar's way back to the list. */
  onPlace?: (place: 'list' | 'one') => void;
}) {
  const [runId, setRunId] = useState<string | undefined>(initial?.kind === 'run' ? initial.id : undefined);
  const trial = initial?.kind === 'run' && initial.id === runId ? initial.trial : undefined;
  useEffect(() => { onPlace?.(runId ? 'one' : 'list'); }, [onPlace, runId]);
  // A draft or a suite opens on its skill's Test tab now: the setup lives there.
  useEffect(() => {
    if (!initial || initial.kind === 'run' || !onSkill) return;
    if (initial.kind === 'draft') { onSkill(initial.target.kind === 'skill' ? initial.target.id : (initial.target.id.split('/')[0] ?? initial.target.id)); return; }
    let stopped = false;
    void bridge().api.evals().then((v) => {
      const s = v.suites.find((x) => x.id === initial.id);
      if (!stopped && s) onSkill(s.skills[0] ?? s.title, { suiteId: s.id });
    });
    return () => { stopped = true; };
  }, [initial, onSkill]);
  if (runId) return <TestResult key={runId} runId={runId} initialTrial={trial} onRun={setRunId} onSkill={onSkill} />;
  return <TestsList onOpen={setRunId} team={team} onTeam={onTeam} onSkill={onSkill} />;
}

const TONE = { bone: 'text-bone', blood: 'text-blood-hot', fog: 'text-fog', grave: 'text-grave' } as const;
/** A row's status mark: live while it runs, ✓ ✗ for a verdict, ◐ for some right, a quiet dash where there is none to give. */
const Glyph = ({ mark }: { mark: Mark }) => (mark.glyph === '●' ? <LiveDot />
  : mark.glyph === '○' ? <span aria-hidden className="block h-px w-2 bg-grave" />
  : <span aria-hidden className={cx('text-[13px] font-semibold', TONE[mark.tone])}>{mark.glyph}</span>);
const EMPTY = <span className="text-grave" aria-label="none">—</span>;

function TestsList({ onOpen, team, onTeam, onSkill }: { onOpen: (runId: string) => void; team: TeamView | undefined; onTeam: () => void; onSkill: OnSkill | undefined }) {
  const { value: view, error } = usePoll<EvalsView>(() => bridge().api.evals(), (v) => v.runs.some((r) => runGoing(r.status)) || v.suites.some((s) => s.status === 'drafting'), 1000);
  const { value: checks } = usePoll<CheckSummary[]>(() => bridge().api.checks(), (v) => v.some((c) => c.running), 1000);
  const drafts = view ? waitingDrafts(view.suites) : [];
  const rows = view ? historyRows(view, checks ?? []) : [];
  const summary = view ? testsSummary(rows, drafts.length) : '';
  const open = (r: HistoryRow) => { if (r.kind === 'job') onOpen(r.runId); else onSkill?.(r.skill); };

  return (
    <div className="h-full overflow-auto pb-12">
      <PageHeader title="Tests" summary={view ? <p className="mt-1 min-h-5 text-[13px] text-grave tabular-nums" data-testid="tests-summary">{summary}</p> : <Skeleton className="mt-2 w-56" />} />
      <div className="max-w-5xl space-y-6 px-8">
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        {view && !view.sandbox ? <Tile className="max-w-2xl px-5 py-3 text-sm text-blood-hot" role="alert">{WORDS.mac ? 'No sandbox-exec on this Mac: tests can\'t run here.' : 'No sandbox on Linux yet: tests can\'t run here.'}</Tile> : null}
        {!view && !error ? (
          <div className="overflow-hidden rounded-xl border border-line bg-panel" aria-busy="true" aria-label="Reading tests">
            {[0, 1, 2].map((i) => <div key={i} className="flex h-11 items-center gap-4 border-b border-line px-4 last:border-0"><Skeleton className="w-24" /><Skeleton className="w-32" /><span className="flex-1" /><Skeleton className="w-16" /></div>)}
          </div>
        ) : null}
        {drafts.length ? (
          <section role="region" aria-label="Drafts waiting" className="rise-in">
            <h2 className="mb-2 text-xs font-medium text-grave">Drafts waiting</h2>
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
              {drafts.map((d) => (
                <li key={d.suiteId} data-draft={d.suiteId}>
                  <button type="button" disabled={!onSkill} onClick={() => onSkill?.(d.skill, { suiteId: d.suiteId })}
                    className="no-drag group flex min-h-11 w-full items-center gap-3 px-4 text-left text-[13px] transition-colors hover:bg-ink">
                    <span className="grid w-4 place-items-center">{d.live ? <LiveDot /> : <span aria-hidden className="size-1.5 rounded-full border border-dashed border-fog" />}</span>
                    <span className="font-medium text-bone">{d.skill}</span>
                    <span className={d.live ? 'text-fog' : 'text-grave'}>{d.text}</span>
                    <span aria-hidden className="ml-auto text-grave transition-transform group-hover:translate-x-0.5 group-hover:text-bone">→</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {view && rows.length === 0 && drafts.length === 0 ? (
          <div className="rise-in max-w-2xl rounded-xl border border-dashed border-line-strong px-5 py-5 text-[13px]" role="region" aria-label="No tests yet">
            <p className="font-medium text-bone">No tests yet.</p>
            <p className="mt-1 text-fog">Open a skill and pick Test: first, does your agent use it? Then, does it do the job?</p>
          </div>
        ) : null}
        {rows.length ? (
          <section role="region" aria-label="History" className="rise-in">
            <div className="overflow-hidden rounded-xl border border-line bg-panel">
              <table className="w-full table-fixed text-[13px]">
                <colgroup><col className="w-10" /><col /><col className="w-[30%]" /><col className="w-20" /><col className="w-36" /></colgroup>
                <thead><tr className="border-b border-line text-left text-xs font-medium text-grave">
                  <th className="py-2 pl-4"><span className="sr-only">Status</span></th><th className="px-3 py-2">Skill</th><th className="px-3 py-2">Result</th><th className="px-3 py-2 text-right">Cost</th><th className="py-2 pr-4 pl-3 text-right">When</th>
                </tr></thead>
                <tbody onKeyDown={(e) => arrowFocus(e, '[data-row-open]')}>
                  {rows.map((r) => (
                    <tr key={r.key} className="group cursor-pointer border-b border-line transition-colors last:border-0 hover:bg-ink" onClick={() => open(r)} data-history={r.key}>
                      <td className="py-2 pl-4"><span className="grid w-4 place-items-center"><Glyph mark={r.mark} /></span></td>
                      <td className="px-3 py-1.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <button type="button" data-row-open className="no-drag -ml-1.5 min-h-8 max-w-[60%] shrink-0 truncate rounded-md px-1.5 text-left font-medium text-bone" title={r.skill} onClick={(e) => { e.stopPropagation(); open(r); }}>{r.skill}</button>
                          <span className="min-w-0 truncate text-grave" data-testid="history-test" title={historyTest(r)}>{historyTest(r)}</span>
                        </div>
                      </td>
                      <td className={cx('truncate px-3 py-1.5 tabular-nums', r.mark.tone === 'blood' ? 'text-blood-hot' : r.mark.tone === 'bone' ? 'text-bone' : 'text-fog')} data-testid="history-result" title={r.result}>{r.result}</td>
                      <td className="px-3 py-1.5 text-right text-fog tabular-nums" data-testid="history-cost">{r.spendUsd !== null ? money(r.spendUsd) : r.going ? EMPTY : <span className="text-grave" title="The agent didn't say what it cost">unknown</span>}</td>
                      <td className="py-1.5 pr-4 pl-3 text-right whitespace-nowrap text-grave tabular-nums">{r.going ? <span className="text-fog">now</span> : when(r.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
        {team && team.status.state !== 'unpaired' ? <TeamEvals team={team} local={view} onTeam={onTeam} /> : null}
      </div>
    </div>
  );
}
