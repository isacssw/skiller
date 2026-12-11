import { useEffect, useState } from 'react';
import type { WorkflowEntry } from '../../../../src/core/types.ts';
import type { EvalsView, RunRow, SkillEvidence, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, DRAFT_SIZES, DRAFT_SIZE_HINT, Icon, PageHeader, Segmented, Tile, cx, draftTasks, errorText, usePopover, type DraftSize, arrowFocus, LiveDot, WORDS } from '../../ui/index.ts';
import { DEEP_CHECKS_HOME, DEEP_CHECK_ABOUT, countsLine, draftTargets, latestRunLine, money, runCounts, runGoing, runRowStatus, suiteState, type DraftTarget } from './evals.logic.ts';
import { RunPanel } from './RunPanel.tsx';
import { Studio } from './Studio.tsx';
import { TeamEvals } from './TeamEvals.tsx';
import { usePoll } from './usePoll.ts';
import type { EvalOpen } from '../../shell/nav.logic.ts';

/** The list of deep checks and their runs; one deep check's page; one run with its grid and transcripts. */
export function EvalsScreen({ untested, open: initial, team, onTeam, onSkill, onCompare, onViewing, onPlace }: {
  untested: number; open?: EvalOpen; team?: TeamView | undefined; onTeam: () => void; onSkill?: (name: string) => void;
  /** The suite open in Eval Studio, for the Inbox to leave out. */
  onViewing?: (suite: { id: string; status: string | null } | null) => void;
  onCompare?: (c: { entry: string; before: string; after: string }) => void;
  /** Whether the list or one deep check (or run) is on screen, for the view bar's way back to the list. */
  onPlace?: (place: 'list' | 'one') => void;
}) {
  const [open, setOpen] = useState<EvalOpen | undefined>(initial);
  useEffect(() => { onPlace?.(open ? 'one' : 'list'); }, [onPlace, open]);
  if (open?.kind === 'run') return <RunPanel key={open.id} runId={open.id} initialTrial={open.trial} onSuite={(id) => setOpen({ kind: 'suite', id })} onSkill={onSkill} onCompare={onCompare} />;
  if (open) return <Studio key={open.kind === 'suite' ? open.id : `${open.target.kind}:${open.target.id}`} open={open} onBack={() => setOpen(undefined)} onRun={(id) => setOpen({ kind: 'run', id })} onViewing={onViewing} />;
  return <EvalsList untested={untested} onOpen={setOpen} team={team} onTeam={onTeam} />;
}

/** Draft eval: a short menu of what has no suite yet, workflows first. */
function DraftMenu({ targets, onDraft }: { targets: DraftTarget[]; onDraft: (target: DraftTarget['target'], tasks: number | null) => void }) {
  const groups = (['Maps', 'Skills'] as const).map((g) => ({ g, items: targets.filter((t) => t.group === g) })).filter((x) => x.items.length > 0);
  const popover = usePopover();
  const [size, setSize] = useState<DraftSize>('full');
  return (
    <details ref={popover} className="relative">
      <summary className="no-drag flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg bg-bone px-3 text-[13px] font-medium text-void hover:bg-white [&::-webkit-details-marker]:hidden">Set up a deep check<Icon name="chevron-down" /></summary>
      <div className="absolute top-9 right-0 z-20 max-h-96 w-[22rem] overflow-auto rounded-xl border border-line-strong bg-panel p-1.5 shadow-2xl shadow-black" role="group" aria-label="Draft a deep check for">
        <div className="space-y-1 px-2 pt-1 pb-2" data-testid="draft-size">
          <Segmented label="Draft size" value={size} options={DRAFT_SIZES.map((d) => ({ value: d.value, label: d.label }))} onChange={setSize} />
          <p className="text-[11px] text-grave">{DRAFT_SIZE_HINT}</p>
        </div>
        {groups.map(({ g, items }) => (
          <div key={g} className="py-1">
            <div className="px-2 pb-1 text-[11px] text-grave">{g}</div>
            {items.map((t) => (
              <button key={`${t.target.kind}:${t.target.id}`} type="button" onClick={() => onDraft(t.target, draftTasks(size))} className="no-drag flex h-8 w-full items-center rounded-lg px-2 text-left text-[13px] text-bone hover:bg-ink focus-visible:bg-ink">
                {t.label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </details>
  );
}

function EvalsList({ untested, onOpen, team, onTeam }: { untested: number; onOpen: (open: EvalOpen) => void; team: TeamView | undefined; onTeam: () => void }) {
  const { value: view, error } = usePoll<EvalsView>(() => bridge().api.evals(), (v) => v.runs.some((r) => runGoing(r.status)), 1000);
  const [workflows, setWorkflows] = useState<WorkflowEntry[]>([]);
  const [evidence, setEvidence] = useState<SkillEvidence[]>([]);
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    void bridge().api.workflows().then((w) => setWorkflows(w.filter((e) => e.kind !== 'skill')));
    void bridge().api.evidence().then(setEvidence);
  }, []);
  const history = DEEP_CHECKS_HOME === 'check-tab';
  const targets = view && !history ? draftTargets(workflows, evidence, view.suites) : [];
  const titles = new Map(view?.suites.map((s) => [s.id, s.title]));
  const latest = view ? latestRunLine(view.runs, titles) : null;
  const wheres = [...new Set(view?.suites.map((s) => s.where))];
  const oneWhere = wheres.length === 1 ? wheres[0] : undefined;
  const run = (suiteId: string, version: number) => {
    setFailed(undefined);
    bridge().api.startRun({ suiteId, version, scope: 'all' }).then((r) => onOpen({ kind: 'run', id: r.manifest.id }), (e: unknown) => setFailed(errorText(e)));
  };
  const going = view?.runs.some((r) => runGoing(r.status)) ?? false;
  const counts = !view ? <span>Reading deep checks and runs…</span>
    // The latest run leads only while it runs: once done, it is the first row of Runs below.
    : latest && view.runs[0] && runGoing(view.runs[0].status) ? (
      <button type="button" className="no-drag -ml-1 inline-flex min-h-7 items-center gap-1.5 rounded-md px-1 hover:text-bone" onClick={() => { const r = view.runs[0]; if (r) onOpen({ kind: 'run', id: r.id }); }}
        title={countsLine(view.suites.length, view.runs.length, 0)}>
        <LiveDot /><span data-testid="latest-run">{latest.text}</span>
      </button>
    )
    : view.suites.length ? <span data-testid="evals-counts">{countsLine(view.suites.length, view.runs.length, team?.evals?.runs.length ?? 0)}</span> : null;

  return (
    <div className="h-full overflow-auto pb-10">
      <PageHeader title={history ? 'Deep check runs' : 'Deep checks'} summary={
        <div className="mt-1 space-y-0.5 text-[13px]">
          <p className="text-fog" data-testid="evals-about">{history ? 'Every deep check run, newest first. Set one up from a skill\'s Check tab.' : DEEP_CHECK_ABOUT}</p>
          {counts ? <p className="flex flex-wrap items-center gap-3 text-grave" data-testid="evals-summary">{counts}</p> : null}
        </div>
      }>
        {targets.length > 0 ? <DraftMenu targets={targets} onDraft={(target, tasks) => onOpen({ kind: 'draft', target, ...(tasks ? { tasks } : {}) })} /> : null}
      </PageHeader>
      <div className="space-y-5 px-8">
        {error || failed ? <p role="alert" className="text-sm font-medium text-blood-hot">{error ?? failed}</p> : null}
        {view && !view.sandbox ? <Tile className="max-w-2xl px-5 py-3 text-sm text-blood-hot" role="alert">{WORDS.mac ? 'No sandbox-exec on this Mac: trials can\'t run here. Drafting works.' : 'No sandbox on Linux yet: trials can\'t run here. Drafting with T3 Code works.'}</Tile> : null}
        {view && view.suites.length === 0 ? (
          <Tile className="max-w-2xl space-y-1 px-5 py-4 text-sm text-fog" role="region" aria-label="No deep checks yet">
            <p className="font-medium text-bone">No deep checks yet.</p>
            <p>{untested === 1 ? '1 coding skill has' : `${untested} coding skills have`} none. Set one up and your agent writes the test tasks; you approve them before anything runs.</p>
          </Tile>
        ) : null}
        {view && view.suites.length > 0 && !history ? (
          <section role="region" aria-label="Your deep checks">
            <div className="overflow-hidden rounded-xl border border-line">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-line text-left text-xs font-medium text-grave">
                <th className="px-4 py-2">Deep check</th><th className="px-4 py-2">State</th><th className="px-4 py-2">Last run</th>{oneWhere ? null : <th className="px-4 py-2">Runs on</th>}<th className="px-4 py-2"><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody onKeyDown={(e) => arrowFocus(e, '[data-row-open]')}>
                {view.suites.map((s) => {
                  const last = s.lastRun ? runRowStatus(s.lastRun) : null;
                  const st = suiteState(s);
                  return (
                  <tr key={s.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-ink/60" onClick={() => onOpen({ kind: 'suite', id: s.id })} data-suite={s.id}>
                    <td className="px-4 py-1.5"><button type="button" data-row-open className="no-drag -ml-1.5 min-h-8 rounded-md px-1.5 font-medium text-bone hover:underline" onClick={(e) => { e.stopPropagation(); onOpen({ kind: 'suite', id: s.id }); }} title={`${s.tasks} test task${s.tasks === 1 ? '' : 's'}`}>{s.title}</button></td>
                    <td className="px-4 py-1.5" data-testid="suite-state"><span className={cx('inline-flex items-center gap-1.5', st.runs !== null ? 'text-bone' : 'text-fog')}>
                      {s.status === 'drafting' ? <LiveDot /> : <span aria-hidden className={st.runs !== null ? 'text-bone' : 'text-grave'}>{st.runs !== null ? '●' : '○'}</span>}{st.word}</span></td>
                    <td className="px-4 py-1.5 text-fog tabular-nums" data-testid="suite-last-run">
                      {s.lastRun && last ? <span title={runCounts(s.lastRun.counts)}><span aria-hidden className={TONE[last.tone]}>{last.glyph}</span> {last.text}</span> : <span className="text-grave">Not run yet</span>}
                    </td>
                    {oneWhere ? null : <td className="px-4 py-1.5 text-fog">{s.where}</td>}
                    <td className="px-4 py-1.5 text-right whitespace-nowrap">
                      {st.waiting ? <Button size="sm" tone={st.runs === null ? 'primary' : 'ghost'} onClick={(e) => { e.stopPropagation(); onOpen({ kind: 'suite', id: s.id, approve: true }); }}>Approve…</Button> : null}
                      {st.runs !== null ? <Button size="sm" tone="handle" className="ml-2" disabled={going} title={going ? 'A run is going.' : undefined} onClick={(e) => { e.stopPropagation(); if (st.runs !== null) run(s.id, st.runs); }}>Run</Button> : null}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </section>
        ) : null}
        {view && view.runs.length > 0 ? <RunsTable runs={view.runs} titles={titles} onOpen={(id) => onOpen({ kind: 'run', id })} /> : null}
        {team && team.status.state !== 'unpaired' ? <TeamEvals team={team} local={view} onTeam={onTeam} /> : null}
      </div>
    </div>
  );
}

const TONE = { bone: 'text-bone', blood: 'text-blood-hot', fog: 'text-fog', grave: 'text-grave' } as const;

function RunsTable({ runs, titles, onOpen }: { runs: RunRow[]; titles: Map<string, string>; onOpen: (id: string) => void }) {
  // One agent for every run: named once in the heading, not on every row.
  const agents = [...new Set(runs.map((r) => `${r.agent}${r.model ? ` · ${r.model}` : ''}`))];
  const one = agents.length === 1 ? agents[0] : undefined;
  // A suite whose runs all used one version: the version is on its row in Suites, not repeated on each run.
  const versions = new Map([...new Set(runs.map((r) => r.suite))].map((s) => [s, new Set(runs.filter((r) => r.suite === s).map((r) => r.version)).size]));
  return (
    <section role="region" aria-label="Runs">
      <h2 className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-fog">Runs</h2>
      <div className="overflow-hidden rounded-xl border border-line">
      <table className="w-full text-[13px]">
        <thead><tr className="border-b border-line text-left text-xs font-medium text-grave">
          <th className="px-4 py-2">Run</th><th className="px-4 py-2">Deep check</th><th className="px-4 py-2">Trials passed</th><th className="px-4 py-2 text-right">Spend</th>{one ? null : <th className="px-4 py-2">Agent</th>}
        </tr></thead>
        <tbody onKeyDown={(e) => arrowFocus(e, '[data-row-open]')}>
          {runs.map((r) => {
            const st = runRowStatus(r);
            return (
            <tr key={r.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-ink/60" onClick={() => onOpen(r.id)} data-run={r.id}>
              <td className="px-4 py-1.5"><button type="button" data-row-open className="no-drag -ml-1.5 min-h-8 rounded-md px-1.5 font-medium text-bone hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}>Run #{r.number}</button></td>
              <td className="px-4 py-2 text-fog" title={`v${r.version}`}>{titles.get(r.suite) ?? r.suite}{versions.get(r.suite) === 1 ? '' : ` v${r.version}`}</td>
              <td className={cx('px-4 py-2 tabular-nums', st.tone === 'blood' && r.status === 'errored' ? 'text-blood-hot' : 'text-fog')} data-testid="run-row-status" title={runCounts(r.counts)}>
                <span className="inline-flex items-center gap-1.5">{runGoing(r.status) ? <LiveDot /> : <span aria-hidden className={TONE[st.tone]}>{st.glyph}</span>}{st.text}</span>
              </td>
              <td className="px-4 py-2 text-right text-grave tabular-nums">{money(r.spendUsd)}</td>
              {one ? null : <td className="px-4 py-2 text-fog">{r.agent}{r.model ? ` · ${r.model}` : ''}</td>}
            </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </section>
  );
}
