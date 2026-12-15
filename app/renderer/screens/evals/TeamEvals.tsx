import { useEffect, useRef, useState } from 'react';
import type { EvalsView, RunView, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Badge, Button, Eyebrow, Tile, cx, errorText, sentText, when } from '../../ui/index.ts';
import { runCounts, runGoing, runStatusWord } from './evals.logic.ts';
import { agentLine, proposable, teamRunOff } from './team-evals.logic.ts';
import { usePoll } from './usePoll.ts';

/** The team's suites and runs, on the server: Run on <team> (or why not), results everyone reads, and Propose to team. */
export function TeamEvals({ team, local, onTeam }: { team: TeamView; local: EvalsView | undefined; onTeam: () => void }) {
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [runId, setRunId] = useState<string>();
  const name = team.status.state === 'unpaired' ? 'the team' : team.status.team;
  const off = teamRunOff(team);
  const view = team.evals;
  const run = (suiteId: string) => {
    setError(undefined);
    bridge().api.runTeamEval({ suiteId, scope: 'one' }).then((r) => { setRunId(r.manifest.id); onTeam(); }, (e: unknown) => setError(errorText(e)));
  };
  const propose = (suiteId: string) => {
    setError(undefined);
    bridge().api.proposeTeamSuite({ suiteId }).then((p) => { setNote(sentText(p, name)); onTeam(); }, (e: unknown) => setError(errorText(e)));
  };
  const canPropose = proposable(local, team);
  return (
    <Tile className="space-y-3 px-5 py-4" role="region" aria-label="Team deep checks">
      <Eyebrow>Team deep checks · on {name}</Eyebrow>
      <p className="text-xs text-fog" data-testid="team-agent-line">{agentLine(team)}</p>
      {team.offline ? <p className="text-sm font-medium text-blood-hot">{team.offline}</p> : null}
      {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
      {note ? <p role="status" className="text-sm font-medium text-bone">{note}</p> : null}
      {view && view.suites.length ? (
        <ul className="space-y-1.5" aria-label="Team suites">
          {view.suites.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-void/40 px-3 py-2 text-[13px]" data-testid="team-suite" data-suite={s.id}>
              <span className="font-medium text-bone">{s.title}</span>
              <span className="text-fog">{s.lastRun ? `last run ${when(s.lastRun.createdAt)}: ${s.lastRun.counts.passed} of ${s.lastRun.counts.completed} passed` : 'never run'}</span>
              <Badge tone={s.status === 'approved' ? 'handle' : 'outline'}>{s.status.toUpperCase()}</Badge>
              <span className="ml-auto" />
              {s.status === 'approved' ? <Button size="sm" tone="primary" disabled={off !== null} title={off ?? undefined} onClick={() => run(s.id)}>Run on {name}</Button> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-fog">No team suites. Propose one whose skills are on the team.</p>}
      {off && off !== team.offline && view?.suites.length ? <p className="text-xs text-fog" data-testid="team-run-off">{off}</p> : null}
      {canPropose.length ? (
        <div className="flex flex-wrap items-center gap-2" aria-label="Propose to team">
          <span className="text-xs text-fog">Yours, on team skills:</span>
          {canPropose.map((s) => <Button key={s.id} size="sm" tone="ghost" onClick={() => propose(s.id)}>Propose {s.title} to {name}</Button>)}
        </div>
      ) : null}
      {view && view.runs.length ? (
        <table className="w-full text-sm" aria-label="Team runs">
          <thead><tr className="border-b border-line text-left text-xs font-medium text-grave">
            <th className="py-2 pr-4">When</th><th className="px-4 py-2">Test</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Trials</th><th className="px-4 py-2">By</th>
          </tr></thead>
          <tbody>
            {view.runs.map((r) => (
              <tr key={r.id} className={cx('cursor-pointer border-b border-line transition-colors last:border-0 hover:bg-ink', runId === r.id && 'bg-ink')} onClick={() => setRunId(r.id)} data-testid="team-run">
                <td className="py-2 pr-4 font-medium whitespace-nowrap text-bone tabular-nums">{when(r.createdAt)}</td>
                <td className="px-4 py-2 text-fog">{r.suite}</td>
                <td className="px-4 py-2 font-medium text-bone">{runStatusWord(r.status, r.partial)}</td>
                <td className="px-4 py-2 text-fog">{runCounts(r.counts)}</td>
                <td className="px-4 py-2 text-fog">{team.runsBy[r.id] ?? 'someone'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {runId ? <TeamRun key={runId} runId={runId} team={name} onDone={onTeam} /> : null}
    </Tile>
  );
}

/** One team run, read from the server: its status and the task × trial grid. */
function TeamRun({ runId, team, onDone }: { runId: string; team: string; onDone: () => void }) {
  const { value: r, error } = usePoll<RunView>(() => bridge().api.teamRun(runId), (v) => runGoing(v.status), 1000);
  // The team is read again once, when a run seen going here ends; opening a finished run reads nothing more.
  const wasGoing = useRef(false);
  useEffect(() => {
    if (!r) return;
    if (runGoing(r.status)) wasGoing.current = true;
    else if (wasGoing.current) { wasGoing.current = false; onDone(); }
  }, [r, onDone]);
  if (error) return <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p>;
  if (!r) return <p className="text-sm text-fog">Reading the run…</p>;
  return (
    <div className="rise-in rounded-xl border border-line bg-void/40 p-4 text-[13px]" data-testid="team-run-detail" data-status={r.status}>
      <div className="font-medium text-bone">{r.manifest.suite.title} · {when(r.manifest.createdAt)} · {runStatusWord(r.status, r.partial)} · {runCounts(r.counts)}</div>
      <div className="text-xs text-fog" data-testid="team-run-where">Ran on {team} · {r.manifest.agent}{r.manifest.model ? ` · ${r.manifest.model}` : ''}</div>
      <ul className="mt-2 space-y-1 font-mono text-xs">
        {r.grid.map((row) => (
          <li key={row.task}><span className="text-bone">{row.title}</span> <span className="text-fog">{row.cells.map((c) => (c.outcome === 'pass' ? '✓' : c.outcome === 'fail' ? '✗' : c.outcome === 'errored' ? '!' : c.outcome === 'not-run' ? '·' : '…')).join(' ')}</span></li>
        ))}
      </ul>
    </div>
  );
}
