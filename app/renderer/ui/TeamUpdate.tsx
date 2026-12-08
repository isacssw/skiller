import { useEffect, useState } from 'react';
import type { UpdatePreview } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { Button } from './Button.tsx';
import { errorText } from './error.ts';
import { FileDiffs } from './FileDiffs.tsx';
import type { PlanRequest } from './PlanView.tsx';
import { Eyebrow } from './Tile.tsx';

/**
 * Diff & update for a team skill on this Mac: the diff from your copy to the team version, with your local edits
 * called out, then Keep as a private fork or Apply. Both go through a plan you preview. `refresh` reloads it.
 */
export function TeamUpdate({ name, offline, refresh, onPlan }: { name: string; offline: string | null; refresh?: unknown; onPlan: (request: PlanRequest) => void }) {
  const [view, setView] = useState<UpdatePreview>();
  const [err, setErr] = useState<string>();
  useEffect(() => { bridge().api.updatePreview(name).then(setView, (e: unknown) => setErr(errorText(e))); }, [name, refresh]);
  if (!view) return err ? <p role="alert" className="text-sm font-medium text-blood-hot">{err}</p> : <p className="text-sm text-fog">Comparing…</p>;
  return (
    <div className="max-w-4xl space-y-4" data-testid="update-detail">
      <div>
        <Eyebrow>{view.team} v{view.version} · here v{view.installed}</Eyebrow>
        <h2 className="text-lg font-semibold">Update {view.name}</h2>
        {view.edits ? <p className="mt-1 text-sm font-medium text-blood-hot" data-testid="local-edits">Your copy has local edits: Apply moves it to the Trash. Keep as a private fork keeps it, and it stops following the team.</p> : null}
      </div>
      <FileDiffs diffs={view.diff} label="From your copy to the team version" />
      <div className="flex gap-3">
        <Button tone="ghost" onClick={() => onPlan({ load: () => bridge().api.planTeamUpdate({ name: view.name, action: 'fork' }), verb: 'Keep as fork' })}>Keep as a private fork</Button>
        <Button tone="primary" disabled={offline !== null} title={offline ?? undefined} onClick={() => onPlan({ load: () => bridge().api.planTeamUpdate({ name: view.name, action: 'apply' }), verb: 'Apply' })}>Apply</Button>
      </div>
    </div>
  );
}
