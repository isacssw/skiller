import { useEffect, useState } from 'react';
import type { SuggestPreview, TeamSkillRow, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Badge, Button, Dialog, DrawerClose, Eyebrow, cx, drawerClass, useDrawerFocus, useExitGhost, FileDiffs, Select, TeamUpdate, TextArea, Tile, errorText, reviewLine, sentText, versionBy, day, type PlanRequest, WORDS } from '../../ui/index.ts';
import { teamActions, teamBadge, type TeamAction } from './team.logic.ts';

/** A team skill: who shared it, its versions, what is on this Mac, and the actions you have (or why not). */
export function TeamDrawer({ row, team, onClose, onPlan, onTeam }: {
  row: TeamSkillRow; team: TeamView; onClose: () => void; onPlan: (request: PlanRequest) => void; onTeam: () => void;
}) {
  const drawer = useDrawerFocus();
  // It slips out like a skill's drawer, and makes no copy when another drawer takes its place.
  useExitGhost(drawer, ':scope > aside:not(.exit-out)');
  const [open, setOpen] = useState<TeamAction>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const b = teamBadge(row, WORDS);
  const teamName = team.status.state === 'unpaired' ? 'the team' : team.status.team;
  const run = (action: TeamAction) => {
    setError(undefined);
    if (action === 'get') onPlan({ load: () => bridge().api.planGetCopy(row.name), verb: 'Get a copy' });
    else if (action === 'stop') {
      bridge().api.stopSharing(row.name).then(() => { setDone(`${row.name} is no longer shared with ${teamName}. Copies on Macs stay.`); onTeam(); }, (e: unknown) => setError(errorText(e)));
    } else setOpen(action);
  };
  return (
    <aside ref={drawer} tabIndex={-1} className={cx(drawerClass('w-[460px]'), 'outline-none bg-void')} aria-label="Team skill detail">
      <div className="drag h-10 shrink-0" />
      <div className="space-y-4 px-6 pb-8">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-grave">Team · {teamName}</div>
            <h2 className="text-lg font-semibold">{row.name}</h2>
            <p className="selectable mt-1 line-clamp-4 text-sm text-fog">{row.description}</p>
          </div>
          <DrawerClose onClose={onClose} />
        </div>
        <Tile className="space-y-1 text-sm" data-testid="team-skill-state">
          <div className="flex items-center gap-2"><Badge tone={b.tone}>{b.badge}</Badge><span className="text-fog">{b.here}</span></div>
          <p className="text-fog">Team v{row.version} · shared by {row.sharedByYou ? 'you' : row.ownerName}</p>
        </Tile>
        {team.offline ? <Offline text={team.offline} /> : null}
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        {done ? <p role="status" className="text-sm font-medium text-bone">{done}</p> : null}
        <div className="space-y-2" aria-label="Team actions">
          {teamActions(row, team).map((a) => (
            <div key={a.action} className="flex items-center gap-3">
              <Button tone={a.action === 'get' || a.action === 'update' ? 'primary' : 'handle'} disabled={a.off !== null} title={a.off ?? undefined} onClick={() => run(a.action)}>{a.label}</Button>
              {a.off && a.off !== team.offline ? <span className="text-xs text-fog" data-testid="action-off">{a.off}</span> : null}
            </div>
          ))}
        </div>
        <div>
          <Eyebrow>Versions</Eyebrow>
          <ol className="space-y-1.5" aria-label="Versions">
            {[...row.versions].reverse().map((v) => (
              <li key={v.number} className="rounded-xl border border-line px-3 py-2 text-xs text-fog">
                <span className="font-medium text-bone">v{v.number}</span> · {versionBy(v)} · {day(v.at)}
                {v.note ? <div className="selectable mt-0.5 text-grave">“{v.note}”</div> : null}
              </li>
            ))}
          </ol>
        </div>
      </div>
      {open === 'update' ? (
        <Dialog label={`Update ${row.name}`} onClose={() => setOpen(undefined)} wide>
          <TeamUpdate name={row.name} offline={team.offline} onPlan={(r) => { setOpen(undefined); onPlan(r); }} />
        </Dialog>
      ) : null}
      {open === 'suggest' ? <SuggestDialog name={row.name} team={team} onClose={() => setOpen(undefined)} onDone={(text) => { setOpen(undefined); setDone(text); onTeam(); }} /> : null}
      {open === 'undo' ? <UndoDialog row={row} team={team} onClose={() => setOpen(undefined)} onDone={(text) => { setOpen(undefined); setDone(text); onTeam(); }} /> : null}
    </aside>
  );
}

/** Suggest change: your copy against the team version it came from, with a run as eval evidence if you have one. */
function SuggestDialog({ name, team, onClose, onDone }: { name: string; team: TeamView; onClose: () => void; onDone: (text: string) => void }) {
  const [view, setView] = useState<SuggestPreview>();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState('');
  const [runId, setRunId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { bridge().api.suggestPreview(name).then(setView, (e: unknown) => setError(errorText(e))); }, [name]);
  const send = () => {
    setBusy(true);
    bridge().api.suggest({ name, note, runId: runId || null })
      .then((p) => onDone(sentText(p, view?.team ?? 'the team')), (e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog label={`Suggest a change to ${name}`} onClose={onClose} wide>
      <h2 className="mb-1 text-lg font-semibold">Suggest a change to {name}</h2>
      {view ? <p className="text-sm text-fog">Your copy against {view.team} v{view.baseVersion}{view.current !== view.baseVersion ? ` (the team is at v${view.current} now)` : ''}. {reviewLine(team.me?.role, view.team)}</p> : null}
      {error ? <p role="alert" className="mt-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      {view ? (
        <div className="mt-4 space-y-4">
          <FileDiffs diffs={view.diff} label="Your change" empty="Your copy is the same as the team version." />
          {view.runs.length ? (
            <label className="block text-xs font-medium text-fog">Test evidence
              <Select aria-label="Test evidence" value={runId} onChange={(e) => setRunId(e.target.value)} className="mt-1 w-full">
                <option value="">None</option>
                {view.runs.map((r) => <option key={r.runId} value={r.runId}>{r.label}</option>)}
              </Select>
            </label>
          ) : null}
          <TextArea aria-label="Note" rows={2} placeholder="Why (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="w-full" />
          {view.blocked ? <p className="text-sm font-medium text-blood-hot" data-testid="suggest-blocked">{view.blocked}</p> : null}
        </div>
      ) : null}
      <div className="mt-5 flex justify-end gap-3">
        <Button tone="ghost" onClick={onClose}>Cancel</Button>
        <Button tone="primary" disabled={busy || !view || view.blocked !== null} onClick={send}>{busy ? 'Sending…' : 'Suggest change'}</Button>
      </div>
    </Dialog>
  );
}

/** Undo: the previous version's files again, as a new version: a proposal, or published right away by the owner. */
function UndoDialog({ row, team, onClose, onDone }: { row: TeamSkillRow; team: TeamView; onClose: () => void; onDone: (text: string) => void }) {
  const teamName = team.status.state === 'unpaired' ? 'the team' : team.status.team;
  const owner = team.me?.role === 'owner';
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const send = () => {
    setBusy(true);
    bridge().api.proposeUndo({ name: row.name, note })
      .then((p) => onDone(sentText(p, teamName)), (e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog label={`Undo ${row.name}`} onClose={onClose}>
      <h2 className="mb-1 text-lg font-semibold">Undo {row.name} v{row.version}</h2>
      <p className="text-sm text-fog">v{row.version - 1}'s files again, as v{row.version + 1}. {reviewLine(team.me?.role, teamName)}</p>
      {error ? <p role="alert" className="mt-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      <TextArea aria-label="Note" rows={2} placeholder="Why (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="mt-4 w-full" />
      <div className="mt-5 flex justify-end gap-3">
        <Button tone="ghost" onClick={onClose}>Cancel</Button>
        <Button tone="primary" disabled={busy} onClick={send}>{busy ? 'Sending…' : owner ? 'Publish undo' : 'Propose undo'}</Button>
      </div>
    </Dialog>
  );
}

/** Offline: what it means in blood, then what to check, quieter. */
function Offline({ text }: { text: string }) {
  const cut = text.indexOf('. ');
  const head = cut < 0 ? text : text.slice(0, cut + 1);
  const rest = cut < 0 ? '' : text.slice(cut + 2);
  return (
    <div data-testid="team-offline">
      <p className="text-sm font-medium text-blood-hot">{head}</p>
      {rest ? <p className="mt-1 text-xs text-fog">{rest}</p> : null}
    </div>
  );
}
