import { useEffect, useState } from 'react';
import type { WorkflowEntry } from '../../../../src/core/types.ts';
import type { EvalsView, RunRow, SkillEvidence, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { SkillsTouch, StateMark, DRAFT_SIZES, DRAFT_SIZE_HINT, Icon, PageHeader, Segmented, Tile, cx, draftTasks, usePopover, type DraftSize, arrowFocus, LiveDot, WORDS } from '../../ui/index.ts';
import { draftTargets, latestRunLine, money, runCounts, runGoing, runRowStatus, type DraftTarget } from './evals.logic.ts';
import { RunPanel } from './RunPanel.tsx';
import { Studio } from './Studio.tsx';
import { TeamEvals } from './TeamEvals.tsx';
import { usePoll } from './usePoll.ts';
import type { EvalOpen } from '../../shell/nav.logic.ts';

/** Eval suites and runs; Eval Studio for one suite; one run with its grid and transcripts. */
export function EvalsScreen({ untested, open: initial, team, onTeam, onSkill, onCompare, onViewing }: {
  untested: number; open?: EvalOpen; team?: TeamView | undefined; onTeam: () => void; onSkill?: (name: string) => void;
  /** The suite open in Eval Studio, for the Inbox to leave out. */
  onViewing?: (suite: { id: string; status: string | null } | null) => void;
  onCompare?: (c: { entry: string; before: string; after: string }) => void;
}) {
  const [open, setOpen] = useState<EvalOpen | undefined>(initial);
  if (open?.kind === 'run') return <RunPanel key={open.id} runId={open.id} initialTrial={open.trial} onBack={() => setOpen(undefined)} onSuite={(id) => setOpen({ kind: 'suite', id })} onSkill={onSkill} onCompare={onCompare} />;
  if (open) return <Studio key={open.kind === 'suite' ? open.id : `${open.target.kind}:${open.target.id}`} open={open} onBack={() => setOpen(undefined)} onRun={(id) => setOpen({ kind: 'run', id })} onViewing={onViewing} />;
  return <EvalsList untested={untested} onOpen={setOpen} team={team} onTeam={onTeam} />;
}

/** Draft eval: a short menu of what has no suite yet, workflows first. */
function DraftMenu({ targets, onDraft }: { targets: DraftTarget[]; onDraft: (target: DraftTarget['target'], tasks: number | null) => void }) {
  const groups = (['Workflows', 'Skills'] as const).map((g) => ({ g, items: targets.filter((t) => t.group === g) })).filter((x) => x.items.length > 0);
  const popover = usePopover();
  const [size, setSize] = useState<DraftSize>('full');
  return (
    <details ref={popover} className="relative">
      <summary className="no-drag flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg bg-bone px-3 text-[13px] font-medium text-void hover:bg-white [&::-webkit-details-marker]:hidden">Set up a deep check<Icon name="chevron-down" /></summary>
      <div className="absolute top-9 right-0 z-20 max-h-96 w-[22rem] overflow-auto rounded-xl border border-line-strong bg-panel p-1.5 shadow-2xl shadow-black" role="group" aria-label="Draft an eval for">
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
  useEffect(() => {
    void bridge().api.workflows().then((w) => setWorkflows(w.filter((e) => e.kind !== 'skill')));
    void bridge().api.evidence().then(setEvidence);
  }, []);
  const targets = view ? draftTargets(workflows, evidence, view.suites) : [];
  const titles = new Map(view?.suites.map((s) => [s.id, s.title]));
  const latest = view ? latestRunLine(view.runs, titles) : null;
  const wheres = [...new Set(view?.suites.map((s) => s.where))];
  const oneWhere = wheres.length === 1 ? wheres[0] : undefined;
  const summary = !view ? <span>Reading suites and runs…</span>
    : view.suites.length === 0 ? <span>No eval suites yet.</span>
    // The latest run leads only while it runs: once done, it is the first row of Runs below.
    : latest && view.runs[0] && runGoing(view.runs[0].status) ? (
      <button type="button" className="no-drag -ml-1 inline-flex items-center gap-1.5 rounded-md px-1 hover:text-bone" onClick={() => { const r = view.runs[0]; if (r) onOpen({ kind: 'run', id: r.id }); }}
        title={`${view.suites.length} suite${view.suites.length === 1 ? '' : 's'} · ${view.runs.length} run${view.runs.length === 1 ? '' : 's'}`}>
        {runGoing(view.runs[0].status) ? <LiveDot /> : <span aria-hidden className={TONE[latest.tone]}>{latest.glyph}</span>}<span data-testid="latest-run">{latest.text}</span>
      </button>
    )
    : <span data-testid="evals-counts">{`${view.suites.length} suite${view.suites.length === 1 ? '' : 's'} · ${view.runs.length === 0 ? 'no runs yet' : `${view.runs.length} run${view.runs.length === 1 ? '' : 's'}`}`}</span>;

  return (
    <div className="h-full overflow-auto pb-10">
      <PageHeader title="Deep checks" summary={<p className="mt-1 flex flex-wrap items-center gap-3 text-[13px] text-fog"><span data-testid="evals-summary">{summary}</span><span title="Trials run on a copy of your skills in a sandbox, on a small test repository."><SkillsTouch writes={false} /></span></p>}>
        {targets.length > 0 ? <DraftMenu targets={targets} onDraft={(target, tasks) => onOpen({ kind: 'draft', target, ...(tasks ? { tasks } : {}) })} /> : null}
      </PageHeader>
      <div className="space-y-5 px-8">
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        {view && !view.sandbox ? <Tile className="max-w-2xl px-5 py-3 text-sm text-blood-hot" role="alert">{WORDS.mac ? 'This Mac has no macOS sandbox-exec, so Skiller won\'t run trials here. Drafting still works.' : 'Skiller has no sandbox for Linux yet, so it won\'t run trials here. Drafting with T3 Code still works.'}</Tile> : null}
        {view && view.suites.length === 0 ? (
          <Tile className="max-w-2xl px-5 py-4 text-sm text-fog" role="region" aria-label="No evals yet">
            {untested === 1 ? '1 skill has' : `${untested} skills have`} no eval yet. The built-in agent drafts a suite; you approve it; it runs in a sandbox.
          </Tile>
        ) : null}
        {view && view.suites.length > 0 ? (
          <section role="region" aria-label="Suites">
            <h2 className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-fog">Suites</h2>
            <div className="overflow-hidden rounded-xl border border-line">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-line text-left text-xs font-medium text-grave">
                <th className="px-4 py-2">Suite</th><th className="px-4 py-2">Tasks</th><th className="px-4 py-2">Version</th><th className="px-4 py-2">Last run</th>{oneWhere ? null : <th className="px-4 py-2">Runs on</th>}
              </tr></thead>
              <tbody onKeyDown={(e) => arrowFocus(e, '[data-row-open]')}>
                {view.suites.map((s) => {
                  const last = s.lastRun ? runRowStatus(s.lastRun) : null;
                  return (
                  <tr key={s.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-ink/60" onClick={() => onOpen({ kind: 'suite', id: s.id })} data-suite={s.id}>
                    <td className="px-4 py-2"><button type="button" data-row-open className="font-medium text-bone hover:underline" onClick={(e) => { e.stopPropagation(); onOpen({ kind: 'suite', id: s.id }); }}>{s.title}</button></td>
                    <td className="px-4 py-2 text-fog tabular-nums" title={`A ${s.targetKind} suite`}>{s.status === 'drafting' ? 'drafting…' : s.tasks}</td>
                    <td className="px-4 py-2 text-fog tabular-nums"><span className="inline-flex items-center gap-2">{s.approved ? <span className="inline-flex items-center gap-2" data-testid="approved-version">v{s.approved}<StateMark state="approved" /></span> : null}{s.version > 0 ? `v${s.version}` : ''}<StateMark state={s.status === 'approved' ? 'approved' : s.status === 'drafting' ? 'running' : 'draft'}>{s.status === 'approved' ? 'Approved' : s.status === 'drafting' ? 'Drafting' : s.status === 'retired' ? 'Retired' : 'Draft'}</StateMark></span></td>
                    <td className="px-4 py-2 text-fog tabular-nums">
                      {s.lastRun && last ? <span title={runCounts(s.lastRun.counts)}><span aria-hidden className={TONE[last.tone]}>{last.glyph}</span> #{s.lastRun.number} · {last.text}</span> : <span className="text-grave" title="Never run">—</span>}
                    </td>
                    {oneWhere ? null : <td className="px-4 py-2 text-fog">{s.where}</td>}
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
          <th className="px-4 py-2">Run</th><th className="px-4 py-2">Suite</th><th className="px-4 py-2">Trials passed</th><th className="px-4 py-2 text-right">Spend</th>{one ? null : <th className="px-4 py-2">Agent</th>}
        </tr></thead>
        <tbody onKeyDown={(e) => arrowFocus(e, '[data-row-open]')}>
          {runs.map((r) => {
            const st = runRowStatus(r);
            return (
            <tr key={r.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-ink/60" onClick={() => onOpen(r.id)} data-run={r.id}>
              <td className="px-4 py-2"><button type="button" data-row-open className="font-medium text-bone hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}>Run #{r.number}</button></td>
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
