import { useEffect, useState } from 'react';
import type { CheckSummary, EvalsView, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { LiveDot, PageHeader, Tile, WORDS, arrowFocus, cx, when } from '../../ui/index.ts';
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
const Glyph = ({ mark }: { mark: Mark }) => (mark.glyph === '●' ? <LiveDot /> : <span aria-hidden className={TONE[mark.tone]}>{mark.glyph}</span>);

function TestsList({ onOpen, team, onTeam, onSkill }: { onOpen: (runId: string) => void; team: TeamView | undefined; onTeam: () => void; onSkill: OnSkill | undefined }) {
  const { value: view, error } = usePoll<EvalsView>(() => bridge().api.evals(), (v) => v.runs.some((r) => runGoing(r.status)) || v.suites.some((s) => s.status === 'drafting'), 1000);
  const { value: checks } = usePoll<CheckSummary[]>(() => bridge().api.checks(), (v) => v.some((c) => c.running), 1000);
  const drafts = view ? waitingDrafts(view.suites) : [];
  const rows = view ? historyRows(view, checks ?? []) : [];
  const summary = view ? testsSummary(rows, drafts.length) : 'Reading tests…';
  const open = (r: HistoryRow) => { if (r.kind === 'job') onOpen(r.runId); else onSkill?.(r.skill); };

  return (
    <div className="h-full overflow-auto pb-10">
      <PageHeader title="Tests" summary={<p className="mt-1 text-[13px] text-grave" data-testid="tests-summary">{summary}</p>} />
      <div className="space-y-5 px-8">
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        {view && !view.sandbox ? <Tile className="max-w-2xl px-5 py-3 text-sm text-blood-hot" role="alert">{WORDS.mac ? 'No sandbox-exec on this Mac: tests can\'t run here.' : 'No sandbox on Linux yet: tests can\'t run here.'}</Tile> : null}
        {drafts.length ? (
          <section role="region" aria-label="Drafts waiting">
            <h2 className="mb-2 text-[13px] font-medium text-fog">Drafts waiting</h2>
            <ul className="overflow-hidden rounded-xl border border-line">
              {drafts.map((d) => (
                <li key={d.suiteId} className="border-b border-line last:border-0" data-draft={d.suiteId}>
                  <button type="button" disabled={!onSkill} onClick={() => onSkill?.(d.skill, { suiteId: d.suiteId })}
                    className="no-drag flex min-h-10 w-full items-center gap-3 px-4 text-left text-[13px] hover:bg-ink/60">
                    {d.live ? <LiveDot /> : <span aria-hidden className="text-grave">○</span>}
                    <span className="font-medium text-bone">{d.skill}</span><span className="text-fog">{d.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {view && rows.length === 0 && drafts.length === 0 ? (
          <Tile className="max-w-2xl space-y-1 px-5 py-4 text-sm text-fog" role="region" aria-label="No tests yet">
            <p className="font-medium text-bone">No tests yet.</p>
            <p>Open a skill and pick Test: first, does your agent use it? Then, does it do the job?</p>
          </Tile>
        ) : null}
        {rows.length ? (
          <section role="region" aria-label="History">
            <h2 className="mb-2 text-[13px] font-medium text-fog">History</h2>
            <div className="overflow-hidden rounded-xl border border-line">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-line text-left text-xs font-medium text-grave">
                  <th className="px-4 py-2">Skill</th><th className="px-4 py-2">Test</th><th className="px-4 py-2">Result</th><th className="px-4 py-2 text-right">Spend</th><th className="px-4 py-2 text-right">When</th>
                </tr></thead>
                <tbody onKeyDown={(e) => arrowFocus(e, '[data-row-open]')}>
                  {rows.map((r) => (
                    <tr key={r.key} className="cursor-pointer border-b border-line last:border-0 hover:bg-ink/60" onClick={() => open(r)} data-history={r.key}>
                      <td className="px-4 py-1.5"><button type="button" data-row-open className="no-drag -ml-1.5 min-h-8 rounded-md px-1.5 font-medium text-bone hover:underline" onClick={(e) => { e.stopPropagation(); open(r); }}>{r.skill}</button></td>
                      <td className="px-4 py-1.5 text-fog" data-testid="history-test">{historyTest(r)}</td>
                      <td className={cx('px-4 py-1.5 tabular-nums', r.mark.tone === 'blood' ? 'text-blood-hot' : 'text-fog')} data-testid="history-result"><span className="inline-flex items-center gap-1.5"><Glyph mark={r.mark} /><span>{r.result}</span></span></td>
                      <td className="px-4 py-1.5 text-right text-grave tabular-nums">{r.kind === 'job' && r.spendUsd !== null ? money(r.spendUsd) : ''}</td>
                      <td className="px-4 py-1.5 text-right text-grave whitespace-nowrap">{r.going ? 'now' : when(r.at)}</td>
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
